'use client';

// Accounts › Tax withheld (TASKS P4-05, R12 block 7, BR-TWH-02/04/05): income / sales tax customers
// kept back on their BRVs (written at verification — a register, not the ledger), and for each BRV
// whether its tax challan has come: received / part received / pending, with counts per tax. The
// income tax / sales tax form (customer, BRVs ticked) marks entries received and credits the ledger. A wrong
// entry is cancelled by a reversing entry (no challan on it).
import { TAX_KINDS, businessDate, zTaxWithheldCreate } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCheck2, Loader2, Plus, ReceiptText, RotateCcw, Search } from 'lucide-react';
import Link from 'next/link';
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { ReasonDialog } from '@/components/common/dialogs';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { CustomerPicker } from '@/components/customers/customer-picker';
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
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

function NewEntryDialog({ open, onOpenChange, onDone }) {
  const s = useSession();
  const [customer, setCustomer] = useState(null);
  const [v, setV] = useState({
    taxKind: 'IT',
    date: businessDate(new Date()),
    amount: '',
    docType: '',
    docNo: '',
    remarks: '',
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const field = (k) => ({
    id: `tw-${k}`,
    value: v[k],
    onChange: (e) => setV((x) => ({ ...x, [k]: e.target.value })),
  });
  const save = async (e) => {
    e.preventDefault();
    const parsed = zTaxWithheldCreate.safeParse({
      ...v,
      customerCode: customer?.customerCode ?? '',
      docType: v.docType || null,
      docNo: v.docNo || null,
      remarks: v.remarks || null,
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      await api('/tax-withheld', { method: 'POST', body: parsed.data });
      toast.success('Tax withheld recorded');
      onDone();
      onOpenChange(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const err = (k) => (errors[k] ? <p className="text-xs text-danger">{errors[k]}</p> : null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={save} noValidate>
          <DialogHeader>
            <DialogTitle>Record tax withheld</DialogTitle>
            <DialogDescription>Tax the customer deducted when paying DCL.</DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-3">
            <ProblemAlert error={error} />
            <div className="space-y-1.5">
              <Label htmlFor="tw-cust">Customer</Label>
              <CustomerPicker
                id="tw-cust"
                brnch={s.branch}
                value={customer}
                onChange={setCustomer}
              />
              {err('customerCode')}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tw-kind">Tax</Label>
                <Select
                  value={v.taxKind}
                  onValueChange={(k) => setV((x) => ({ ...x, taxKind: k }))}
                >
                  <SelectTrigger id="tw-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TAX_KINDS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tw-date">Date</Label>
                <Input type="date" {...field('date')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tw-amount">Amount (PKR)</Label>
                <Input
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  {...field('amount')}
                />
                {err('amount')}
              </div>
              <div className="grid grid-cols-[80px_1fr] gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="tw-docType">Doc</Label>
                  <Input placeholder="BRV" maxLength={10} {...field('docType')} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tw-docNo">Doc #</Label>
                  <Input maxLength={30} {...field('docNo')} />
                </div>
              </div>
            </div>
            {err('docType')}
            <div className="space-y-1.5">
              <Label htmlFor="tw-remarks">Remarks</Label>
              <Input maxLength={400} {...field('remarks')} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const STATUS = {
  PENDING: ['warning', 'challan pending'],
  PARTIAL: ['info', 'part received'],
  RECEIVED: ['success', 'received'],
  REVERSED: ['neutral', 'reversed'],
};

export default function TaxWithheldPage() {
  const s = useSession();
  const qc = useQueryClient();
  const [f, setF] = useQueryStates({
    view: parseAsString.withDefault('entries'),
    status: parseAsString.withDefault('all'),
    kind: parseAsString.withDefault('all'),
    brv: parseAsString.withDefault(''),
    page: parseAsInteger.withDefault(1),
  });
  const [newOpen, setNewOpen] = useState(false);
  const [rev, setRev] = useState(null);
  const params = {
    page: f.page,
    pageSize: 50,
    status: f.status === 'all' ? undefined : f.status,
    kind: f.kind === 'all' ? undefined : f.kind,
    brv: /^d{1,12}$/.test(f.brv) ? f.brv : undefined,
  };
  const [brvInput, setBrvInput] = useState(f.brv);
  const chSummary = useQuery({
    queryKey: ['tax-withheld', 'challan-summary'],
    queryFn: () => api('/tax-withheld/challan-summary'),
  });
  const entries = useQuery({
    queryKey: ['tax-withheld', 'list', params],
    queryFn: () => api(`/tax-withheld${qs(params)}`),
    enabled: f.view === 'entries',
    placeholderData: (p) => p,
  });
  const summary = useQuery({
    queryKey: ['tax-withheld', 'summary'],
    queryFn: () => api('/tax-withheld/summary'),
    enabled: f.view === 'summary',
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tax-withheld'] });
  const canEdit = s.can('note.create');

  const columns = [
    { id: 'd', header: 'Date', cell: ({ row }) => fmtDate(row.original.date) },
    {
      id: 'c',
      header: 'Customer',
      cell: ({ row }) => `${row.original.customerCode} ${row.original.customerName ?? ''}`,
    },
    { id: 'k', header: 'Tax', cell: ({ row }) => TAX_KINDS[row.original.taxKind] },
    {
      id: 'doc',
      header: 'Document',
      cell: ({ row }) =>
        row.original.docType === 'REV'
          ? `reverses #${row.original.docNo}`
          : [row.original.docType, row.original.docNo].filter(Boolean).join(' ') || '—',
    },
    {
      id: 'a',
      header: 'Withheld',
      meta: { className: 'text-right' },
      cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.amount)}</span>,
    },
    {
      id: 'cr',
      header: 'Received',
      meta: { className: 'text-right' },
      cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.certReceived)}</span>,
    },
    {
      id: 'o',
      header: 'Outstanding',
      meta: { className: 'text-right' },
      cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.outstanding)}</span>,
    },
    {
      id: 'st',
      header: 'Challan',
      cell: ({ row: { original: e } }) => {
        const [tone, text] = STATUS[e.challanStatus] ?? ['neutral', ''];
        return (
          <div>
            <StatusBadge tone={tone}>{text}</StatusBadge>
            {e.receivedOn && (
              <div className="mt-0.5 text-xs text-muted-foreground">
                {fmtDate(e.receivedOn)}
                {e.noteSrlNo && (
                  <>
                    {' · '}
                    <Link
                      className="text-primary hover:underline"
                      href={`/accounts/notes/${e.brnch}/C/${e.noteSrlNo}`}
                    >
                      CN {e.noteSrlNo}
                    </Link>
                  </>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'x',
      header: '',
      cell: ({ row }) => {
        const e = row.original;
        const open = e.docType !== 'REV' && !e.reversedBy;
        if (!canEdit || !open) return null;
        return (
          <div className="flex justify-end gap-1">
            {Number(e.outstanding) > 0 && (
              <Button size="sm" variant="ghost" asChild>
                <Link
                  href={`/accounts/tax-form${qs({ kind: e.taxKind, customer: e.customerCode, tw: e.twId })}`}
                  aria-label={`${TAX_KINDS[e.taxKind]} form for ${e.docType ?? ''} ${e.docNo ?? e.twId}`}
                >
                  <FileCheck2 className="size-4" />
                </Link>
              </Button>
            )}
            {Number(e.certReceived) === 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRev(e)}
                aria-label={`Reverse entry ${e.twId}`}
              >
                <RotateCcw className="size-4" />
              </Button>
            )}
          </div>
        );
      },
    },
  ];
  const sumColumns = [
    {
      id: 'c',
      header: 'Customer',
      cell: ({ row }) => `${row.original.customerCode} ${row.original.customerName ?? ''}`,
    },
    { id: 'k', header: 'Tax', cell: ({ row }) => TAX_KINDS[row.original.taxKind] },
    ...columns.slice(4, 7),
  ];

  return (
    <>
      <PageHeader
        icon={ReceiptText}
        title="Tax withheld"
        subtitle="Income and sales tax customers kept back on their BRVs, and for each BRV whether its tax challan has come. Filling the income tax / sales tax form marks it received and credits the ledger."
        crumbs={[{ label: 'Accounts' }, { label: 'Tax withheld' }]}
        actions={
          canEdit && (
            <Button onClick={() => setNewOpen(true)}>
              <Plus className="size-4" /> Record tax withheld
            </Button>
          )
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {(chSummary.data?.items ?? []).map((x) => (
          <div key={x.taxKind} className="rounded-lg border bg-card p-4 text-sm">
            <div className="text-xs text-muted-foreground">{TAX_KINDS[x.taxKind]} on BRVs</div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                <span className="font-semibold text-success">{x.received}</span> received
              </span>
              <span>
                <span className="font-semibold">{x.partial}</span> part received
              </span>
              <span>
                <span className="font-semibold text-warning">{x.pending}</span> pending
              </span>
            </div>
            <div className="mt-1 text-xs text-muted-foreground tabular-nums">
              Withheld {fmtPKR(x.withheld)} · received {fmtPKR(x.challans)} · outstanding{' '}
              {fmtPKR(x.outstanding)}
            </div>
          </div>
        ))}
      </div>
      <Section>
        <Tabs value={f.view} onValueChange={(v) => setF({ view: v, page: 1 })} className="mb-3">
          <TabsList>
            <TabsTrigger value="entries">Entries</TabsTrigger>
            <TabsTrigger value="summary">Per customer</TabsTrigger>
          </TabsList>
        </Tabs>
        {f.view === 'entries' ? (
          <>
            <div className="mb-3 flex flex-wrap gap-3">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setF({ brv: brvInput.trim(), page: 1 });
                }}
              >
                <Input
                  aria-label="BRV no."
                  placeholder="BRV no."
                  inputMode="numeric"
                  className="w-40 font-mono"
                  value={brvInput}
                  onChange={(e) => setBrvInput(e.target.value)}
                />
                <Button type="submit" variant="outline" size="icon" aria-label="Find BRV">
                  <Search className="size-4" />
                </Button>
              </form>
              <Select value={f.status} onValueChange={(v) => setF({ status: v, page: 1 })}>
                <SelectTrigger className="w-48" aria-label="Challan status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All BRVs</SelectItem>
                  <SelectItem value="PENDING">Challan pending</SelectItem>
                  <SelectItem value="PARTIAL">Part received</SelectItem>
                  <SelectItem value="RECEIVED">Received</SelectItem>
                </SelectContent>
              </Select>
              <Select value={f.kind} onValueChange={(v) => setF({ kind: v, page: 1 })}>
                <SelectTrigger className="w-40" aria-label="Tax">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Both taxes</SelectItem>
                  {Object.entries(TAX_KINDS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ProblemAlert error={entries.error} className="mb-3" />
            <DataTable
              columns={columns}
              data={entries.data}
              loading={entries.isLoading}
              onPageChange={(p) => setF({ page: p })}
              rowKey={(r) => r.twId}
              empty="No tax withheld recorded."
            />
          </>
        ) : (
          <>
            <ProblemAlert error={summary.error} className="mb-3" />
            <DataTable
              columns={sumColumns}
              data={summary.data?.items ?? []}
              loading={summary.isLoading}
              rowKey={(r) => `${r.customerCode}|${r.taxKind}`}
              empty="Nothing outstanding."
            />
          </>
        )}
      </Section>
      {newOpen && <NewEntryDialog open={newOpen} onOpenChange={setNewOpen} onDone={refresh} />}
      <ReasonDialog
        open={!!rev}
        onOpenChange={(o) => !o && setRev(null)}
        title="Reverse the entry"
        description="A reversing entry with the opposite amount is recorded."
        confirmLabel="Reverse"
        destructive
        onConfirm={async (reason) => {
          await api(`/tax-withheld/${rev.twId}/reverse`, { method: 'POST', body: { reason } });
          toast.success('Entry reversed');
          refresh();
        }}
      />
    </>
  );
}
