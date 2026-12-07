'use client';

// Share log (REQUIREMENTS_SPEC 10.4, TASKS P5-08): every e-mail, WhatsApp link and file share —
// source, filters, recipient, channel, user, time, link expiry and status.
import { useQuery } from '@tanstack/react-query';
import { Share2 } from 'lucide-react';
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs';
import { DataTable } from '@/components/common/data-table';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';

const CHANNEL = { EMAIL: 'E-mail', WA: 'WhatsApp', FILE: 'Share panel' };
const TONE = { SENT: 'success', LINK: 'info', FAILED: 'danger' };

const columns = [
  { accessorKey: 'sentOn', header: 'When', cell: ({ getValue }) => fmtDateTime(getValue()) },
  { accessorKey: 'usrid', header: 'User' },
  { accessorKey: 'code', header: 'Report / document' },
  { accessorKey: 'customerCode', header: 'Customer', cell: ({ getValue }) => getValue() ?? '—' },
  { accessorKey: 'channel', header: 'Channel', cell: ({ getValue }) => CHANNEL[getValue()] },
  { accessorKey: 'recipient', header: 'Recipient' },
  { accessorKey: 'fileName', header: 'File', cell: ({ getValue }) => getValue() ?? '—' },
  {
    accessorKey: 'linkExpires',
    header: 'Link valid until',
    cell: ({ getValue }) => (getValue() ? fmtDate(getValue()) : '—'),
  },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <span className="flex flex-col gap-0.5">
        <StatusBadge tone={TONE[row.original.status]}>
          {row.original.status === 'LINK' ? 'link made' : row.original.status.toLowerCase()}
        </StatusBadge>
        {row.original.error && (
          <span className="line-clamp-2 max-w-xs text-xs text-danger">{row.original.error}</span>
        )}
      </span>
    ),
  },
];

export default function ShareLogPage() {
  const [q, setQ] = useQueryStates({
    channel: parseAsString.withDefault('all'),
    customer: parseAsString.withDefault(''),
    user: parseAsString.withDefault(''),
    from: parseAsString.withDefault(''),
    to: parseAsString.withDefault(''),
    page: parseAsInteger.withDefault(1),
  });
  const params = {
    channel: q.channel === 'all' ? undefined : q.channel,
    customer: q.customer || undefined,
    user: q.user || undefined,
    from: q.from || undefined,
    to: q.to || undefined,
    page: q.page,
    pageSize: 50,
  };
  const list = useQuery({
    queryKey: ['share', 'log', params],
    queryFn: () => api(`/share/log${qs(params)}`),
  });
  const filter = (k) => (e) => setQ({ [k]: e.target.value || null, page: 1 });
  return (
    <>
      <PageHeader
        icon={Share2}
        title="Share log"
        subtitle="Every report and document sent by e-mail, WhatsApp or the share panel."
        crumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Share log' }]}
      />
      <Section>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Tabs
            value={q.channel}
            onValueChange={(v) => setQ({ channel: v === 'all' ? null : v, page: 1 })}
          >
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              {Object.entries(CHANNEL).map(([k, v]) => (
                <TabsTrigger key={k} value={k}>
                  {v}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="space-y-1.5">
            <Label htmlFor="sl-cust">Customer code</Label>
            <Input id="sl-cust" className="w-36" value={q.customer} onChange={filter('customer')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sl-user">User</Label>
            <Input id="sl-user" className="w-32" value={q.user} onChange={filter('user')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sl-from">From</Label>
            <Input id="sl-from" type="date" value={q.from} onChange={filter('from')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sl-to">To</Label>
            <Input id="sl-to" type="date" value={q.to} onChange={filter('to')} />
          </div>
        </div>
        <ProblemAlert error={list.error} className="mb-3" />
        <DataTable
          columns={columns}
          data={list.data}
          loading={list.isLoading}
          onPageChange={(page) => setQ({ page })}
          rowKey={(r) => r.shareId}
          empty="Nothing shared yet."
        />
      </Section>
    </>
  );
}
