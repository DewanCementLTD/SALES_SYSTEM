'use client';

// Accounts › Ledger reconciliation (TASKS P5-10, BR-LED-02): the nightly / manual runs that
// recompute each document's DO / DC ledger amount from its source and list any difference.
import { RECON_GROUPS } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Play, Scale } from 'lucide-react';
import { parseAsInteger, useQueryState } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { ReconFlag } from '@/components/dashboard/widgets';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

function RunDetail({ runId }) {
  const q = useQuery({
    queryKey: ['ledger', 'recon', 'run', runId],
    queryFn: () => api(`/ledger/recon/runs/${runId}`),
  });
  if (q.error) return <ProblemAlert error={q.error} />;
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const r = q.data;
  return (
    <Section
      title={`Run ${r.runId} · ${fmtDate(r.runDate)} · branch .${r.brnch}`}
      icon={Scale}
      actions={<ReconFlag status={r.status} />}
    >
      <p className="mb-3 text-sm text-muted-foreground">
        {r.docsChecked} documents, {r.rowsChecked} ledger rows checked
        {r.rowsUnchecked
          ? ` · ${r.rowsUnchecked} rows of other kinds (opening etc.) not checked`
          : ''}
        {r.error ? ` · ${r.error}` : ''}
      </p>
      {r.diffs.length === 0 ? (
        <p className="text-sm">Every document agrees with its ledger rows.</p>
      ) : (
        <div className="space-y-6">
          <Table aria-label="Differences per customer">
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Ledger</TableHead>
                <TableHead className="text-right">Difference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.byCustomer.map((c) => (
                <TableRow key={`${c.customerCode}-${c.ledgerType}`}>
                  <TableCell>{c.customerCode}</TableCell>
                  <TableCell>{c.ledgerType}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPKR(c.diff)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Table aria-label="Differences per document">
            <TableHeader>
              <TableRow>
                <TableHead>Document</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Ledger</TableHead>
                <TableHead className="text-right">Expected</TableHead>
                <TableHead className="text-right">On ledger</TableHead>
                <TableHead className="text-right">Difference</TableHead>
                <TableHead>Note</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.diffs.map((d) => (
                <TableRow key={d.lineNo}>
                  <TableCell title={RECON_GROUPS[d.group]}>
                    {d.group} {d.ref}
                  </TableCell>
                  <TableCell>{d.customerName ?? d.customerCode}</TableCell>
                  <TableCell>{d.ledgerType}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPKR(d.expected)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPKR(d.actual)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums text-danger">
                    {fmtPKR(d.diff)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{d.note}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

export default function LedgerReconPage() {
  const s = useSession();
  const qc = useQueryClient();
  const [runId, setRunId] = useQueryState('run', parseAsInteger);
  const [busy, setBusy] = useState(false);
  const runs = useQuery({
    queryKey: ['ledger', 'recon', 'runs'],
    queryFn: () => api('/ledger/recon/runs?brnch=all'),
  });
  const runNow = async () => {
    setBusy(true);
    try {
      const r = await api('/ledger/recon/run', { method: 'POST', body: { brnch: s.branch } });
      toast.success(r.status === 'OK' ? 'Ledgers agree' : `${r.diffCount} difference(s) found`);
      await qc.invalidateQueries({ queryKey: ['ledger', 'recon'] });
      await qc.invalidateQueries({ queryKey: ['dashboards'] });
      setRunId(r.runId);
    } catch (err) {
      toast.error(err.detail ?? err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader
        title="Ledger reconciliation"
        subtitle="Each night the worker recomputes every document's ledger amount from its source (BR-LED-02)"
        crumbs={[{ label: 'Accounts' }, { label: 'Ledger reconciliation' }]}
        actions={
          <Button onClick={runNow} disabled={busy}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="size-4" aria-hidden="true" />
            )}
            Run now ({s.currentBranch?.name})
          </Button>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Section title="Runs" icon={Scale}>
          {runs.error && <ProblemAlert error={runs.error} />}
          {runs.data && runs.data.items.length === 0 && (
            <p className="text-sm text-muted-foreground">No run yet.</p>
          )}
          <ul className="divide-y">
            {(runs.data?.items ?? []).map((r) => (
              <li key={r.runId}>
                <button
                  type="button"
                  onClick={() => setRunId(r.runId)}
                  aria-current={runId === r.runId ? 'true' : undefined}
                  className="flex w-full items-center gap-3 py-2.5 text-left text-sm hover:text-brand-teal aria-[current=true]:font-semibold"
                >
                  <span className="flex-1">
                    {fmtDateTime(r.startedOn)} · .{r.brnch} · {r.kind.toLowerCase()}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {r.docsChecked} docs
                      {r.diffCount ? ` · ${r.diffCount} diff · ${fmtPKR(r.diffTotal)}` : ''}
                    </span>
                  </span>
                  <ReconFlag status={r.status} />
                </button>
              </li>
            ))}
          </ul>
        </Section>
        {runId ? (
          <RunDetail runId={runId} />
        ) : (
          <Section title="Run detail" icon={Scale}>
            <p className="text-sm text-muted-foreground">Choose a run to see its differences.</p>
          </Section>
        )}
      </div>
    </>
  );
}
