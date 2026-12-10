'use client';

// One collection incentive run (BR-INC-04): the dealers' lines; commit writes one draft credit
// note per dealer (then approved like any note); a draft run can be cancelled.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, HandCoins, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ReasonDialog } from '@/components/common/dialogs';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const RUN_TONE = { DRAFT: 'info', COMMITTED: 'success', CANCELLED: 'neutral' };

export default function CollectionIncentiveRunPage() {
  const { brnch, runNo } = useParams();
  const s = useSession();
  const qc = useQueryClient();
  const key = ['collection-incentives', brnch, runNo];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/collection-incentives/${brnch}/${runNo}`),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const run = q.data;
  const refresh = () => qc.invalidateQueries({ queryKey: ['collection-incentives'] });

  const commit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/collection-incentives/${brnch}/${runNo}/commit`, {
        method: 'POST',
        body: {},
        headers: { 'if-match': `"${run.rowVer}"` },
      });
      toast.success(
        `Committed: ${r.lines.filter((l) => l.noteSrlNo).length} draft credit notes written`,
      );
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={HandCoins}
        title={`Collection incentive CIN ${runNo}`}
        subtitle={
          run ? `Collection from ${fmtDate(run.dateFrom)} to ${fmtDate(run.dateTo)}` : undefined
        }
        crumbs={[
          { label: 'Accounts' },
          { label: 'Collection incentives', href: '/accounts/collection-incentives' },
          { label: `CIN ${runNo}` },
        ]}
        actions={
          run?.status === 'DRAFT' && (
            <div className="flex gap-2">
              {s.can('incentive.run') && (
                <Button variant="outline" onClick={() => setCancelling(true)} disabled={busy}>
                  <Ban className="size-4" /> Cancel run
                </Button>
              )}
              {s.can('incentive.commit') && (
                <Button onClick={commit} disabled={busy}>
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  Commit → credit notes
                </Button>
              )}
            </div>
          )
        }
      />
      <ProblemAlert error={q.error ?? error} className="mb-3" />
      {q.isLoading && <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />}
      {run && (
        <Section
          title="Dealers"
          actions={
            <StatusBadge tone={RUN_TONE[run.status] ?? 'neutral'}>
              {run.status.toLowerCase()}
            </StatusBadge>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-2">#</th>
                  <th className="py-2 pr-2">Dealer</th>
                  <th className="py-2 pr-2 text-right">Collection</th>
                  <th className="py-2 pr-2 text-right">Cheque returns</th>
                  <th className="py-2 pr-2 text-right">Before / after</th>
                  <th className="py-2 pr-2 text-right">Net collection</th>
                  <th className="py-2 pr-2 text-right">Booking rate</th>
                  <th className="py-2 pr-2 text-right">Incentive qty</th>
                  <th className="py-2 pr-2 text-right">Rate / ton</th>
                  <th className="py-2 pr-2 text-right">Incentive</th>
                  <th className="py-2">Credit note</th>
                </tr>
              </thead>
              <tbody>
                {run.lines.map((l) => (
                  <tr key={l.lineNo} className="border-b last:border-0 align-top">
                    <td className="py-2 pr-2">{l.lineNo}</td>
                    <td className="py-2 pr-2">
                      <div className="font-mono text-xs">{l.customerCode}</div>
                      <div>{l.customerName}</div>
                      {l.remarks && (
                        <div className="text-xs text-muted-foreground">{l.remarks}</div>
                      )}
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.collection)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.returns)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.adjustment)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.net)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.bookingRate)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.qty)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.ratePerTon)}</td>
                    <td className="py-2 pr-2 text-right font-medium tabular-nums">
                      {fmtPKR(l.amount)}
                    </td>
                    <td className="py-2">
                      {l.noteSrlNo ? (
                        <Link
                          className="text-primary hover:underline"
                          href={`/accounts/notes/${run.brnch}/C/${l.noteSrlNo}`}
                        >
                          CN {l.noteSrlNo}
                        </Link>
                      ) : (
                        '—'
                      )}
                      {l.noteStatus && (
                        <div className="text-xs text-muted-foreground">
                          {l.noteStatus.toLowerCase().replace('_', ' ')}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <td colSpan={7} className="py-2 pr-2 text-right">
                    Total
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(run.qty)}</td>
                  <td />
                  <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(run.total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Saved by {run.createdBy} on {fmtDateTime(run.createdOn)}
            {run.committedBy &&
              ` · committed by ${run.committedBy} on ${fmtDateTime(run.committedOn)}`}
            {run.remarks && ` · ${run.remarks}`}
            {run.cancelReason && ` · cancelled: ${run.cancelReason}`}
          </p>
        </Section>
      )}
      <ReasonDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel run CIN ${runNo}`}
        description="The run stays on record as cancelled; no credit notes are written."
        confirmLabel="Cancel run"
        destructive
        onConfirm={async (reason) => {
          await api(`/collection-incentives/${brnch}/${runNo}/cancel`, {
            method: 'POST',
            body: { reason },
            headers: { 'if-match': `"${run.rowVer}"` },
          });
          toast.success('Run cancelled');
          await refresh();
        }}
      />
    </>
  );
}
