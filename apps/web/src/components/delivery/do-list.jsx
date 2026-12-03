'use client';

// DO lists (PRD 4.8): all DOs and the outstanding view (R10 live: open DOs with remaining qty).
// With a customer picked, DOs can be ticked and printed together in one PDF (feedback 3 Dec 2026).
import { DO_STATUS } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Printer, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { CustomerPicker } from '@/components/customers/customer-picker';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtPKR, fmtQty } from '@/lib/format';
import { printNewAndOpen } from '@/lib/print';
import { qk } from '@/lib/query-keys';
import { useSession } from '@/lib/session';

export const DO_TONE = {
  ISSUED: 'info',
  PARTLY_DISPATCHED: 'warning',
  ON_HOLD: 'danger',
  DISPATCHED: 'success',
  CANCELLED: 'neutral',
};
export const doHref = (d) => `/delivery/do/${d.brnch}/${d.doType}/${d.doNo}`;

/** @param {{ title: string, subtitle: string, crumb: string, icon: any, outstanding?: boolean }} p */
export function DoList({ title, subtitle, crumb, icon, outstanding }) {
  const router = useRouter();
  const [f, setF] = useQueryStates({
    q: parseAsString.withDefault(''),
    status: parseAsString.withDefault('all'),
    customer: parseAsString.withDefault(''),
    page: parseAsInteger.withDefault(1),
  });
  const s = useSession();
  const [q, setQ] = useState(f.q);
  const [customer, setCustomer] = useState(f.customer ? { customerCode: f.customer } : null);
  const [picked, setPicked] = useState(() => new Set());
  const [printing, setPrinting] = useState(false);
  const params = {
    q: f.q || undefined,
    customer: f.customer || undefined,
    status: f.status === 'all' ? undefined : f.status,
    outstanding: outstanding ? 'true' : undefined,
    page: f.page,
    pageSize: 50,
  };
  const list = useQuery({
    queryKey: qk.dos(params),
    queryFn: () => api(`/do${qs(params)}`),
    placeholderData: (p) => p,
  });
  const rowsOnPage = list.data?.items ?? [];
  const keyOf = (r) => `${r.doType}|${r.doNo}`;
  const canBatch = !!f.customer && s.can('do.print');
  const toggle = (k, on) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });
  const allOnPage = rowsOnPage.length > 0 && rowsOnPage.every((r) => picked.has(keyOf(r)));
  const printPicked = async () => {
    setPrinting(true);
    try {
      await printNewAndOpen({
        path: '/do/print-batch',
        body: {
          customerCode: f.customer,
          dos: [...picked].map((k) => {
            const [doType, doNo] = k.split('|');
            return { doType, doNo };
          }),
        },
        entity: 'DELIVERY_ORDER',
        label: `${picked.size} DO`,
      });
    } catch (e) {
      toast.error(e?.detail ?? e?.message ?? 'Print failed');
    } finally {
      setPrinting(false);
    }
  };
  const pickColumn = {
    id: 'pick',
    header: () => (
      <Checkbox
        aria-label="Select all DOs on this page"
        checked={allOnPage}
        onCheckedChange={(v) => rowsOnPage.forEach((r) => toggle(keyOf(r), !!v))}
      />
    ),
    cell: ({ row }) => (
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
      <span onClick={(e) => e.stopPropagation()}>
        <Checkbox
          aria-label={`Select DO ${row.original.doNo}`}
          checked={picked.has(keyOf(row.original))}
          onCheckedChange={(v) => toggle(keyOf(row.original), !!v)}
        />
      </span>
    ),
  };
  const columns = [
    ...(canBatch ? [pickColumn] : []),
    {
      id: 'no',
      header: 'DO #',
      cell: ({ row }) => (
        <Link
          href={doHref(row.original)}
          className="font-mono font-medium text-primary hover:underline"
        >
          {row.original.doNo}
        </Link>
      ),
    },
    { id: 't', header: 'Type', cell: ({ row }) => row.original.doType },
    { id: 'd', header: 'Issued', cell: ({ row }) => fmtDate(row.original.issueDate) },
    {
      id: 'c',
      header: 'Customer',
      cell: ({ row }) => (
        <span>
          <span className="font-mono text-xs">{row.original.customerCode}</span>{' '}
          {row.original.customerName}
        </span>
      ),
    },
    { id: 'p', header: 'Product', cell: ({ row }) => row.original.productCode ?? '—' },
    {
      id: 'q',
      header: 'Qty (t)',
      meta: { className: 'text-right' },
      cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.qtyTon)}</span>,
    },
    {
      id: 'r',
      header: 'Remaining (t)',
      meta: { className: 'text-right' },
      cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.remainingTon)}</span>,
    },
    {
      id: 'v',
      header: 'Value',
      meta: { className: 'text-right' },
      cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.value)}</span>,
    },
    {
      id: 'st',
      header: 'Status',
      cell: ({ row }) => (
        <StatusBadge tone={DO_TONE[row.original.status]}>
          {row.original.status.toLowerCase().replace('_', ' ')}
        </StatusBadge>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        icon={icon}
        title={title}
        subtitle={subtitle}
        crumbs={[{ label: 'Delivery' }, { label: crumb }]}
      />
      <Section>
        <form
          className="mb-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setF({ q, page: 1 });
          }}
        >
          <div className="relative w-72">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="Search DOs"
              placeholder="DO #, OC #, customer"
              className="pl-8"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="w-80">
            <CustomerPicker
              label="Filter by customer"
              brnch={s.branch}
              value={customer}
              placeholder="All customers"
              clearLabel="All customers"
              onChange={(c) => {
                setCustomer(c);
                setPicked(new Set());
                setF({ customer: c?.customerCode ?? '', page: 1 });
              }}
            />
          </div>
          {!outstanding && (
            <Select value={f.status} onValueChange={(v) => setF({ status: v, page: 1 })}>
              <SelectTrigger className="w-48" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {Object.keys(DO_STATUS).map((st) => (
                  <SelectItem key={st} value={st}>
                    {st.toLowerCase().replace('_', ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button type="submit" variant="outline">
            Search
          </Button>
          {canBatch && (
            <Button
              type="button"
              className="ml-auto"
              disabled={picked.size === 0 || printing}
              onClick={printPicked}
            >
              {printing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Printer className="size-4" />
              )}
              Print selected ({picked.size})
            </Button>
          )}
        </form>
        {canBatch && (
          <p className="mb-2 text-xs text-muted-foreground">
            Tick the DOs to print; they come in one PDF, one DO per page (max 50).
          </p>
        )}
        <ProblemAlert error={list.error} className="mb-3" />
        <DataTable
          columns={columns}
          data={list.data}
          loading={list.isLoading}
          onPageChange={(p) => setF({ page: p })}
          onRowClick={(r) => router.push(doHref(r))}
          rowKey={(r) => `${r.brnch}|${r.doType}|${r.doNo}`}
          empty={outstanding ? 'No open DOs.' : 'No DOs.'}
        />
      </Section>
    </>
  );
}
