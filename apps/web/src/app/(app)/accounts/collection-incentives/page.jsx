'use client';

// Accounts › Collection incentives (BR-INC-04): Marketing's "incentive on collection" sheets — per
// period and dealer: collection (verified BRVs) less cheque returns and money of another period,
// turned into tons at the booking rate, × the incentive per ton. Commit writes draft credit notes.
import { useQuery } from '@tanstack/react-query';
import { HandCoins, Plus } from 'lucide-react';
import Link from 'next/link';
import { parseAsInteger, useQueryStates } from 'nuqs';
import { DataTable } from '@/components/common/data-table';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const RUN_TONE = { DRAFT: 'info', COMMITTED: 'success', CANCELLED: 'neutral' };

const columns = [
  {
    id: 'no',
    header: 'Run #',
    cell: ({ row }) => (
      <Link
        href={`/accounts/collection-incentives/${row.original.brnch}/${row.original.runNo}`}
        className="font-mono text-primary hover:underline"
      >
        CIN {row.original.runNo}
      </Link>
    ),
  },
  {
    id: 'p',
    header: 'Collection period',
    cell: ({ row }) => `${fmtDate(row.original.dateFrom)} – ${fmtDate(row.original.dateTo)}`,
  },
  { id: 'l', header: 'Dealers', cell: ({ row }) => row.original.lines },
  {
    id: 'q',
    header: 'Incentive qty (t)',
    meta: { className: 'text-right' },
    cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.qty)}</span>,
  },
  {
    id: 'a',
    header: 'Incentive',
    meta: { className: 'text-right' },
    cell: ({ row }) => <span className="tabular-nums">{fmtPKR(row.original.total)}</span>,
  },
  {
    id: 's',
    header: 'Status',
    cell: ({ row }) => (
      <StatusBadge tone={RUN_TONE[row.original.status] ?? 'neutral'}>
        {row.original.status.toLowerCase()}
      </StatusBadge>
    ),
  },
  { id: 'r', header: 'Remarks', cell: ({ row }) => row.original.remarks ?? '' },
];

export default function CollectionIncentivesPage() {
  const s = useSession();
  const [f, setF] = useQueryStates({ page: parseAsInteger.withDefault(1) });
  const params = { page: f.page, pageSize: 50 };
  const list = useQuery({
    queryKey: ['collection-incentives', 'list', params],
    queryFn: () => api(`/collection-incentives${qs(params)}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHeader
        icon={HandCoins}
        title="Collection incentives"
        subtitle="Incentive on the money a dealer paid in a period, at a rate per ton set per dealer. Commit a run to draft one credit note per dealer. (The deal collection incentive with slabs is under Deal incentives.)"
        crumbs={[{ label: 'Accounts' }, { label: 'Collection incentives' }]}
        actions={
          s.can('incentive.run') && (
            <Button asChild>
              <Link href="/accounts/collection-incentives/new">
                <Plus className="size-4" /> New run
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
          rowKey={(r) => `${r.brnch}|${r.runNo}`}
          empty="No collection incentive runs."
        />
      </Section>
    </>
  );
}
