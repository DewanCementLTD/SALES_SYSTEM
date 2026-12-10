'use client';

// Accounts › Tax challans (BR-TWH-04): the income tax / sales tax challans recorded, each with the
// BRVs it covers and the withholding-tax credit note it posted.
import { TAX_KINDS } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import { FileCheck2, Plus } from 'lucide-react';
import Link from 'next/link';
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs';
import { DataTable } from '@/components/common/data-table';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const columns = [
  {
    id: 'no',
    header: 'Challan',
    cell: ({ row: { original: c } }) => (
      <Link
        href={`/accounts/tax-challans/${c.brnch}/${c.taxKind}/${encodeURIComponent(c.challanNo)}`}
        className="font-mono text-primary hover:underline"
      >
        {c.challanNo}
      </Link>
    ),
  },
  { id: 'd', header: 'Date', cell: ({ row }) => fmtDate(row.original.challanDate) },
  { id: 'k', header: 'Tax', cell: ({ row }) => TAX_KINDS[row.original.taxKind] },
  {
    id: 'c',
    header: 'Customer',
    cell: ({ row }) => `${row.original.customerCode} ${row.original.customerName ?? ''}`,
  },
  { id: 'b', header: 'BRVs', cell: ({ row }) => row.original.brvs },
  {
    id: 'a',
    header: 'Amount',
    meta: { className: 'text-right' },
    cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.amount)}</span>,
  },
  {
    id: 'n',
    header: 'Credit note',
    cell: ({ row: { original: c } }) =>
      c.noteSrlNo ? (
        <Link
          className="text-primary hover:underline"
          href={`/accounts/notes/${c.brnch}/C/${c.noteSrlNo}`}
        >
          CN {c.noteSrlNo}
        </Link>
      ) : (
        '—'
      ),
  },
];

export default function TaxChallansPage() {
  const s = useSession();
  const [f, setF] = useQueryStates({
    kind: parseAsString.withDefault('all'),
    page: parseAsInteger.withDefault(1),
  });
  const params = { page: f.page, pageSize: 50, kind: f.kind === 'all' ? undefined : f.kind };
  const list = useQuery({
    queryKey: ['tax-challans', 'list', params],
    queryFn: () => api(`/tax-challans${qs(params)}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHeader
        icon={FileCheck2}
        title="Tax challans"
        subtitle="Challans customers sent for the tax they kept back. Each one credited the customer's ledger."
        crumbs={[{ label: 'Accounts' }, { label: 'Tax challans' }]}
        actions={
          s.can('note.create') && (
            <div className="flex gap-2">
              <Button asChild variant="outline">
                <Link href="/accounts/tax-challans/new?kind=ST">
                  <Plus className="size-4" /> Sales tax form
                </Link>
              </Button>
              <Button asChild>
                <Link href="/accounts/tax-challans/new?kind=IT">
                  <Plus className="size-4" /> Income tax form
                </Link>
              </Button>
            </div>
          )
        }
      />
      <Section>
        <Tabs value={f.kind} onValueChange={(v) => setF({ kind: v, page: 1 })} className="mb-3">
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="IT">Income tax</TabsTrigger>
            <TabsTrigger value="ST">Sales tax</TabsTrigger>
          </TabsList>
        </Tabs>
        <ProblemAlert error={list.error} className="mb-3" />
        <DataTable
          columns={columns}
          data={list.data}
          loading={list.isLoading}
          onPageChange={(p) => setF({ page: p })}
          rowKey={(r) => `${r.brnch}|${r.taxKind}|${r.challanNo}`}
          empty="No challans recorded."
        />
      </Section>
    </>
  );
}
