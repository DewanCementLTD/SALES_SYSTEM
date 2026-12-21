'use client';

// Accounts › Collection incentives (BR-INC-09): the weekly collection incentive. A week (Monday –
// Sunday) shows what each customer earns under the slab sheet in force (net collection in a range →
// fixed amount); tick customers and post their credit notes. Slab sheets below.
import { addDaysIso, businessDate, dec, weekStart } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  Loader2,
  Plus,
  Search,
  Send,
} from 'lucide-react';
import Link from 'next/link';
import { parseAsString, useQueryStates } from 'nuqs';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ReasonDialog } from '@/components/common/dialogs';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const lastWeek = () => addDaysIso(weekStart(businessDate(new Date())), -7);
const range = (l) => `${fmtPKR(l.from)} – ${l.to ? fmtPKR(l.to) : 'and above'}`;

export default function CollectionIncentivesPage() {
  const s = useSession();
  const qc = useQueryClient();
  const [f, setF] = useQueryStates({ week: parseAsString.withDefault(lastWeek()) });
  const week = weekStart(f.week);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const q = useQuery({
    queryKey: ['collection-weeks', s.branch, week],
    queryFn: () => api(`/collection-weeks/${s.branch}/${week}`),
    enabled: !!s.branch,
  });
  const sheets = useQuery({
    queryKey: ['collection-slabs'],
    queryFn: () => api('/collection-slabs?pageSize=20'),
  });
  const w = q.data;
  const canPay = !!w?.weekOver && !!w?.sheet && s.can('incentive.commit');
  const shown = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (w?.lines ?? []).filter(
      (l) =>
        !t ||
        l.customerCode.toLowerCase().includes(t) ||
        (l.customerName ?? '').toLowerCase().includes(t),
    );
  }, [w, search]);
  const open = shown.filter((l) => !l.noteSrlNo);
  const allPicked = open.length > 0 && open.every((l) => picked.has(l.customerCode));
  const pickedTotal = (w?.lines ?? [])
    .filter((l) => picked.has(l.customerCode))
    .reduce((a, l) => a.plus(dec(l.amount)), dec(0));
  const goWeek = (iso) => {
    setPicked(new Set());
    setF({ week: iso });
  };
  const toggle = (code, on) =>
    setPicked((x) => {
      const n = new Set(x);
      if (on) n.add(code);
      else n.delete(code);
      return n;
    });

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/collection-weeks/${s.branch}/${week}/pay`, {
        method: 'POST',
        body: { customers: [...picked] },
      });
      toast.success(`${picked.size} credit note(s) posted to the customers' ledgers`);
      setPicked(new Set());
      await qc.invalidateQueries({ queryKey: ['collection-weeks'] });
      await qc.invalidateQueries({ queryKey: ['collection-slabs'] });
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
        title="Collection incentives"
        subtitle="Weekly (Monday – Sunday): a customer's net collection (verified BRVs less sales tax paid by the customer and cheque returns) falls in a slab and earns its fixed amount. Tick the customers to pay; each gets a credit note in the ledger."
        crumbs={[{ label: 'Accounts' }, { label: 'Collection incentives' }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" asChild>
              <Link href="/accounts/collection-incentives/runs">Old runs</Link>
            </Button>
            {s.can('incentive.run') && (
              <Button asChild>
                <Link href="/accounts/collection-incentives/slabs/new">
                  <Plus className="size-4" /> New slab sheet
                </Link>
              </Button>
            )}
          </div>
        }
      />
      <Section
        title={`Week ${fmtDate(week)} – ${fmtDate(addDaysIso(week, 6))}`}
        actions={<span className="font-semibold tabular-nums">{fmtPKR(w?.total ?? '0')}</span>}
      >
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous week"
            onClick={() => goWeek(addDaysIso(week, -7))}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <div className="space-y-1">
            <Label htmlFor="cw-week">Week of</Label>
            <Input
              id="cw-week"
              type="date"
              value={week}
              onChange={(e) => e.target.value && goWeek(weekStart(e.target.value))}
            />
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next week"
            onClick={() => goWeek(addDaysIso(week, 7))}
          >
            <ChevronRight className="size-4" />
          </Button>
          <div className="relative ml-auto w-full sm:w-72">
            <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="Search customers"
              placeholder="Search code or name"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <ProblemAlert error={q.error ?? error} className="mb-3" />
        {q.isLoading && <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />}
        {w && (
          <>
            <p className="mb-3 text-xs text-muted-foreground">
              {w.sheet
                ? `Slab sheet ${w.sheet.sheetNo} (from ${fmtDate(w.sheet.validFrom)}). `
                : 'No slab sheet is in force for this week. '}
              {w.weekOver
                ? 'The week is over: tick customers to post their credit notes.'
                : 'The week is not over yet: figures so far; paying opens after Sunday.'}
            </p>
            {shown.length === 0 ? (
              <p className="text-sm text-muted-foreground">No customer has reached a slab.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="w-8 py-2 pr-2">
                        {canPay && (
                          <Checkbox
                            aria-label="Select all shown"
                            checked={allPicked}
                            onCheckedChange={(on) =>
                              setPicked((x) => {
                                const n = new Set(x);
                                for (const l of open)
                                  if (on) n.add(l.customerCode);
                                  else n.delete(l.customerCode);
                                return n;
                              })
                            }
                          />
                        )}
                      </th>
                      <th className="py-2 pr-2">Customer</th>
                      <th className="py-2 pr-2 text-right">Collection</th>
                      <th className="py-2 pr-2 text-right">Cheque returns</th>
                      <th className="py-2 pr-2 text-right">Net</th>
                      <th className="py-2 pr-2 text-right">Slab</th>
                      <th className="py-2 pr-2 text-right">Incentive</th>
                      <th className="py-2">Credit note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((l) => (
                      <tr key={l.customerCode} className="border-b last:border-0">
                        <td className="py-2 pr-2">
                          {canPay && !l.noteSrlNo && (
                            <Checkbox
                              aria-label={`Select ${l.customerCode}`}
                              checked={picked.has(l.customerCode)}
                              onCheckedChange={(on) => toggle(l.customerCode, !!on)}
                            />
                          )}
                        </td>
                        <td className="py-2 pr-2">
                          <span className="font-mono text-xs">{l.customerCode}</span>{' '}
                          {l.customerName ?? ''}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {fmtPKR(l.collection)}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.returns)}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.net)}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{range(l)}</td>
                        <td className="py-2 pr-2 text-right font-medium tabular-nums">
                          {fmtPKR(l.amount)}
                        </td>
                        <td className="py-2">
                          {l.noteSrlNo ? (
                            <Link
                              className="text-primary hover:underline"
                              href={`/accounts/notes/${w.brnch}/C/${l.noteSrlNo}`}
                            >
                              CN {l.noteSrlNo}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {canPay && (
              <div className="mt-3 flex justify-end">
                <Button onClick={pay} disabled={busy || picked.size === 0}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  Post credit notes ({picked.size}) · {fmtPKR(pickedTotal.toFixed(2))}
                </Button>
              </div>
            )}
          </>
        )}
      </Section>
      <Section title="Slab sheets" className="mt-4">
        <ProblemAlert error={sheets.error} className="mb-3" />
        {(sheets.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No slab sheets yet.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {sheets.data.items.map((sh) => (
              <div key={`${sh.brnch}|${sh.sheetNo}`} className="rounded-md border p-3 text-sm">
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span>
                    Sheet {sh.sheetNo} · from {fmtDate(sh.validFrom)}
                  </span>
                  <StatusBadge tone={sh.status === 'ACTIVE' ? 'success' : 'neutral'}>
                    {sh.status === 'ACTIVE' ? 'Active' : 'Cancelled'}
                  </StatusBadge>
                </div>
                <table className="mt-2 w-full">
                  <tbody>
                    {sh.slabs.map((x) => (
                      <tr key={x.from} className="border-t">
                        <td className="py-1">{range(x)}</td>
                        <td className="py-1 text-right tabular-nums">Rs {fmtPKR(x.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {sh.remarks && <p className="mt-1 text-xs text-muted-foreground">{sh.remarks}</p>}
                {sh.status === 'CANCELLED' && (
                  <p className="mt-1 text-xs text-muted-foreground">{sh.cancelReason}</p>
                )}
                {sh.status === 'ACTIVE' && sh.paidCount === 0 && s.can('incentive.run') && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-2"
                    onClick={() => setCancelling(sh)}
                  >
                    <Ban className="size-4" /> Cancel sheet
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>
      <ReasonDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel slab sheet ${cancelling?.sheetNo ?? ''}`}
        description="The sheet stays on record as cancelled; the previous sheet is in force again for its weeks."
        confirmLabel="Cancel sheet"
        destructive
        onConfirm={async (reason) => {
          await api(`/collection-slabs/${cancelling.brnch}/${cancelling.sheetNo}/cancel`, {
            method: 'POST',
            body: { reason },
            headers: { 'if-match': `"${cancelling.rowVer}"` },
          });
          toast.success('Slab sheet cancelled');
          setCancelling(null);
          await qc.invalidateQueries({ queryKey: ['collection-slabs'] });
          await qc.invalidateQueries({ queryKey: ['collection-weeks'] });
        }}
      />
    </>
  );
}
