'use client';

// Accounts › Targets (PRD 4.13, TASKS P4-04, BR-INC-02): monthly targets with achievement, and the
// incentive slab sheets (achievement % → Rs per ton per target kind). The latest sheet of a month
// sets the target incentive (BR-INC-06), posted as credit notes for the customers Accounts selects (Incentives page).
import { SLAB_KINDS, businessDate, zSlabSheet } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Target, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtQty } from '@/lib/format';
import { useSession } from '@/lib/session';

const columns = [
  {
    id: 'no',
    header: 'Target #',
    cell: ({ row }) => (
      <Link
        href={`/accounts/targets/${row.original.brnch}/${row.original.serno}`}
        className="font-mono text-primary hover:underline"
      >
        {row.original.serno}
      </Link>
    ),
  },
  {
    id: 'm',
    header: 'Month',
    cell: ({ row }) => <span className="font-mono">{row.original.month ?? '—'}</span>,
  },
  { id: 'd', header: 'Date', cell: ({ row }) => fmtDate(row.original.date) },
  {
    id: 'c',
    header: 'Customers',
    cell: ({ row }) =>
      row.original.customerCode
        ? `${row.original.customerCode} ${row.original.customerName ?? ''} (old layout)`
        : row.original.lineCount,
  },
  {
    id: 'q',
    header: 'Target (t)',
    meta: { className: 'text-right' },
    cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.qty)}</span>,
  },
  { id: 'w', header: 'Working days', cell: ({ row }) => row.original.workDays ?? '—' },
  { id: 'r', header: 'Remarks', cell: ({ row }) => row.original.remarks ?? '' },
];

function NewSlabSheetDialog({ open, onOpenChange, onDone }) {
  const [h, setH] = useState({ month: '', date: businessDate(new Date()), remarks: '' });
  const [slabs, setSlabs] = useState([{ kind: 'NORMAL', pct: '', amount: '' }]);
  const [errors, setErrors] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const setSlab = (i, k, v) => setSlabs((x) => x.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const save = async (e) => {
    e.preventDefault();
    const parsed = zSlabSheet.safeParse({ ...h, remarks: h.remarks || null, slabs });
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((i) => `${i.path.join(' › ')}: ${i.message}`));
      return;
    }
    setErrors([]);
    setBusy(true);
    setError(null);
    try {
      const r = await api('/targets/slabs', { method: 'POST', body: parsed.data });
      if (r.warning) toast.warning(`Slab sheet saved. ${r.warning}`, { duration: 10000 });
      else toast.success('Slab sheet saved');
      onDone();
      onOpenChange(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={save} noValidate>
          <DialogHeader>
            <DialogTitle>New incentive slab sheet</DialogTitle>
            <DialogDescription>
              Achievement % reached → incentive in Rs per ton (on all tons of the month), per kind
              of target, for one target month. The latest sheet of a month counts.
            </DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-3">
            <ProblemAlert error={error} />
            {errors.length > 0 && (
              <ul role="alert" className="list-disc pl-5 text-sm text-danger">
                {errors.slice(0, 6).map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ss-month">Target month</Label>
                <Input
                  id="ss-month"
                  placeholder="YYYYMM"
                  maxLength={6}
                  className="font-mono"
                  value={h.month}
                  onChange={(e) => setH((x) => ({ ...x, month: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ss-date">Date</Label>
                <Input
                  id="ss-date"
                  type="date"
                  value={h.date}
                  onChange={(e) => setH((x) => ({ ...x, date: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ss-rem">Remarks</Label>
                <Input
                  id="ss-rem"
                  maxLength={200}
                  value={h.remarks}
                  onChange={(e) => setH((x) => ({ ...x, remarks: e.target.value }))}
                />
              </div>
            </div>
            {slabs.map((s, i) => (
              <div key={i} className="grid grid-cols-[1fr_110px_130px_auto] items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor={`ss-k-${i}`}>Slab {i + 1}</Label>
                  <Select value={s.kind} onValueChange={(v) => setSlab(i, 'kind', v)}>
                    <SelectTrigger id={`ss-k-${i}`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(SLAB_KINDS).map(([k, label]) => (
                        <SelectItem key={k} value={k}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`ss-p-${i}`}>Achieved %</Label>
                  <Input
                    id={`ss-p-${i}`}
                    inputMode="decimal"
                    className="text-right"
                    value={s.pct}
                    onChange={(e) => setSlab(i, 'pct', e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`ss-a-${i}`}>Rs per ton</Label>
                  <Input
                    id={`ss-a-${i}`}
                    inputMode="decimal"
                    className="text-right"
                    value={s.amount}
                    onChange={(e) => setSlab(i, 'amount', e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove slab ${i + 1}`}
                  disabled={slabs.length === 1}
                  onClick={() => setSlabs((x) => x.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSlabs((x) => [...x, { kind: 'NORMAL', pct: '', amount: '' }])}
            >
              <Plus className="size-4" /> Add slab
            </Button>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Save slab sheet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SlabSheets() {
  const s = useSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['targets', 'slabs'], queryFn: () => api('/targets/slabs') });
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Achievement % → incentive in Rs per ton. After the month ends the latest sheet of that
          month is applied to the month&apos;s target and posted to the customers&apos; ledgers.
        </p>
        {s.can('target.update') && (
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="size-4" /> New slab sheet
          </Button>
        )}
      </div>
      <ProblemAlert error={q.error} className="mb-3" />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(q.data?.items ?? []).map((sh) => (
          <div key={sh.percId} className="rounded-md border p-3 text-sm">
            <div className="flex justify-between font-medium">
              <span>Month {sh.month ?? '—'}</span>
              <span className="font-mono text-muted-foreground">#{sh.percId}</span>
            </div>
            {sh.remarks && <div className="text-muted-foreground">{sh.remarks}</div>}
            <table className="mt-2 w-full">
              <tbody>
                {sh.slabs.map((x, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-1">{SLAB_KINDS[x.kind] ?? 'Other (old column)'}</td>
                    <td className="py-1 text-right tabular-nums">≥ {x.pct ?? '—'}%</td>
                    <td className="py-1 text-right tabular-nums">
                      {x.amount ? `Rs ${x.amount}/t` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {!q.isLoading && !q.data?.items?.length && (
          <p className="text-sm text-muted-foreground">No slab sheets.</p>
        )}
      </div>
      {open && (
        <NewSlabSheetDialog
          open={open}
          onOpenChange={setOpen}
          onDone={() => qc.invalidateQueries({ queryKey: ['targets', 'slabs'] })}
        />
      )}
    </>
  );
}

export default function TargetsPage() {
  const s = useSession();
  const [f, setF] = useQueryStates({
    view: parseAsString.withDefault('targets'),
    page: parseAsInteger.withDefault(1),
  });
  const params = { page: f.page, pageSize: 50 };
  const list = useQuery({
    queryKey: ['targets', 'list', params],
    queryFn: () => api(`/targets${qs(params)}`),
    enabled: f.view === 'targets',
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHeader
        icon={Target}
        title="Targets"
        subtitle="Monthly targets per customer, achievement from the DOs issued, incentive posted for the customers you select, and slab sheets."
        crumbs={[{ label: 'Accounts' }, { label: 'Targets' }]}
        actions={
          <div className="flex gap-2">
            {s.can('incentive.view') && (
              <Button variant="outline" asChild>
                <Link href="/accounts/targets/incentives">Incentives</Link>
              </Button>
            )}
            {s.can('target.update') && (
              <Button asChild>
                <Link href="/accounts/targets/new">
                  <Plus className="size-4" /> New target
                </Link>
              </Button>
            )}
          </div>
        }
      />
      <Section>
        <Tabs value={f.view} onValueChange={(v) => setF({ view: v, page: 1 })} className="mb-3">
          <TabsList>
            <TabsTrigger value="targets">Targets</TabsTrigger>
            <TabsTrigger value="slabs">Slab sheets</TabsTrigger>
          </TabsList>
        </Tabs>
        {f.view === 'targets' ? (
          <>
            <ProblemAlert error={list.error} className="mb-3" />
            <DataTable
              columns={columns}
              data={list.data}
              loading={list.isLoading}
              onPageChange={(p) => setF({ page: p })}
              rowKey={(r) => `${r.brnch}|${r.serno}`}
              empty="No targets."
            />
          </>
        ) : (
          <SlabSheets />
        )}
      </Section>
    </>
  );
}
