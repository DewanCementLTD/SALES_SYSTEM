'use client';

import { useQuery } from '@tanstack/react-query';
import { Bell, Building2, ChevronRight, LayoutDashboard, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { parseAsString, useQueryState } from 'nuqs';
import { PageHeader, Section, StatusBadge } from '@/components/common/page';
import { ManagementDashboard, PlantDashboard, SalesDashboard } from '@/components/dashboard/panels';
import { Kpi } from '@/components/dashboard/widgets';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import { useSession } from '@/lib/session';

function greeting(d = new Date()) {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Asia/Karachi',
    }).format(d),
  );
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

// Role dashboards (PRD 4.17, TASKS P5-09): one tab per dashboard the user may see.
const BOARDS = [
  { id: 'sales', label: 'Sales', perm: 'dashboard.sales', Panel: SalesDashboard },
  { id: 'plant', label: 'Plant', perm: 'dashboard.plant', Panel: PlantDashboard },
  {
    id: 'management',
    label: 'Management',
    perm: 'dashboard.management',
    Panel: ManagementDashboard,
  },
];

export default function HomePage() {
  const s = useSession();
  const inbox = useQuery({
    queryKey: qk.approvalsInbox('PENDING'),
    queryFn: () => api('/approvals/inbox'),
    enabled: s.can('approval.inbox'),
  });
  const notes = useQuery({ queryKey: qk.notifications, queryFn: () => api('/notifications') });
  const boards = BOARDS.filter((b) => s.can(b.perm));
  const [tab, setTab] = useQueryState('board', parseAsString.withDefault(''));
  const active = boards.some((b) => b.id === tab) ? tab : boards[0]?.id;
  const fy =
    s.currentBranch?.fiscalYears.find((y) => y.year === s.fiscalYear)?.label ?? s.fiscalYear;

  return (
    <>
      <PageHeader
        icon={LayoutDashboard}
        title={`${greeting()}, ${s.user.fullName.split(' ')[0]}`}
        subtitle={`${s.currentBranch?.name} (.${s.branch}) · Fiscal year ${fy}`}
        crumbs={[{ label: 'Dashboard' }]}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {s.can('approval.inbox') && (
          <Kpi
            icon={ShieldCheck}
            label="Approvals waiting for you"
            value={inbox.data?.length ?? '…'}
            hint="Open your inbox"
            href="/approvals"
            tone="bg-warning-soft text-warning"
          />
        )}
        <Kpi
          icon={Bell}
          label="Unread notifications"
          value={notes.data?.unread ?? '…'}
          hint="From the bell in the top bar"
        />
        <Kpi
          icon={Building2}
          label="Working in"
          value={s.currentBranch?.name}
          hint={`Roles: ${s.roles.join(', ') || 'none in this branch'}`}
          tone="bg-info-soft text-info"
        />
      </div>

      {boards.length > 0 && (
        <Tabs value={active} onValueChange={setTab} className="mt-6">
          <TabsList aria-label="Dashboards">
            {boards.map((b) => (
              <TabsTrigger key={b.id} value={b.id}>
                {b.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {boards.map((b) => (
            <TabsContent key={b.id} value={b.id} className="mt-4">
              {active === b.id && <b.Panel />}
            </TabsContent>
          ))}
        </Tabs>
      )}

      <div className="mt-6 grid gap-6">
        <Section title="Alerts & to-dos" icon={ShieldCheck}>
          {s.can('approval.inbox') && (inbox.data ?? []).length > 0 ? (
            <ul className="divide-y">
              {inbox.data.slice(0, 8).map((r) => (
                <li key={r.reqId}>
                  <Link
                    href={`/approvals/${r.reqId}`}
                    className="flex items-center gap-3 py-3 hover:text-brand-teal"
                  >
                    <StatusBadge status="PENDING">Level {r.currentLevel}</StatusBadge>
                    <span className="flex-1 truncate text-sm">
                      <span className="font-medium">{r.docType.replace(/_/g, ' ')}</span> ·{' '}
                      {r.docKey}
                    </span>
                    <span className="text-xs text-muted-foreground">{ago(r.requestedOn)}</span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing waiting for you.</p>
          )}
        </Section>
      </div>
    </>
  );
}
