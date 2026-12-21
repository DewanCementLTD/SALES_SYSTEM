'use client';

// Accounts › Deal incentives (BR-INC-07): the deal collection incentive sheet of each month — per
// product a booking rate and collection slabs in Rs per bag, for all customers. Worked out and
// posted as credit notes by the worker after the month.
import { useQuery } from '@tanstack/react-query';
import { BadgePercent, Plus } from 'lucide-react';
import Link from 'next/link';
import { parseAsInteger, useQueryStates } from 'nuqs';
import { DataTable } from '@/components/common/data-table';
import { dealState } from '@/components/accounts/deal-state';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const columns = [
  {
    id: 'no',
    header: 'Sheet #',
    cell: ({ row }) => (
      <Link
        href={`/accounts/deal-incentives/${row.original.brnch}/${row.original.sheetNo}`}
        className="font-mono text-primary hover:underline"
      >
        DIN {row.original.sheetNo}
      </Link>
    ),
  },
  {
    id: 'm',
    header: 'Valid',
    cell: ({ row }) => (
      <span className="tabular-nums">
        {fmtDate(row.original.validFrom)} – {fmtDate(row.original.validTo)}
      </span>
    ),
  },
  { id: 'p', header: 'Products', cell: ({ row }) => row.original.productCount },
  {
    id: 'a',
    header: 'Incentive paid',
    meta: { className: 'text-right' },
    cell: ({ row }) => (
      <span className="tabular-nums">{row.original.paid ? fmtPKR(row.original.paid) : '—'}</span>
    ),
  },
  {
    id: 's',
    header: 'Status',
    cell: ({ row }) => {
      const [tone, label] = dealState(row.original);
      return <StatusBadge tone={tone}>{label}</StatusBadge>;
    },
  },
  { id: 'r', header: 'Remarks', cell: ({ row }) => row.original.remarks ?? '' },
];

export default function DealIncentivesPage() {
  const s = useSession();
  const [f, setF] = useQueryStates({ page: parseAsInteger.withDefault(1) });
  const params = { page: f.page, pageSize: 50 };
  const list = useQuery({
    queryKey: ['deal-incentives', 'list', params],
    queryFn: () => api(`/deal-incentives${qs(params)}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHeader
        icon={BadgePercent}
        title="Deal incentives"
        subtitle="Deal collection incentive for a set period (valid from – to): per product, the collection a customer reaches picks one slab (Rs per bag). Posted to the customers' ledgers after the valid-to date."
        crumbs={[{ label: 'Accounts' }, { label: 'Deal incentives' }]}
        actions={
          s.can('incentive.run') && (
            <Button asChild>
              <Link href="/accounts/deal-incentives/new">
                <Plus className="size-4" /> New deal sheet
              </Link>
            </Button>
          )
        }
      />
      <Section>
        <ProblemAlert error={list.error} className="mb-3" />
        <DataTable
          columns={columns}
          data={list.data}
          loading={list.isLoading}
          onPageChange={(p) => setF({ page: p })}
          rowKey={(r) => `${r.brnch}|${r.sheetNo}`}
          empty="No deal sheets."
        />
      </Section>
    </>
  );
}
