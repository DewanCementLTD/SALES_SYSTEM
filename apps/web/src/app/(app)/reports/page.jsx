'use client';

// Reports R1–R13 (PRD 4.18, TASKS P5): the reports I may run; the ones still being built show
// their status.
import { useQuery } from '@tanstack/react-query';
import { BarChart3, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { api } from '@/lib/api';

export default function ReportsPage() {
  const q = useQuery({ queryKey: ['reports', 'list'], queryFn: () => api('/reports') });
  return (
    <>
      <PageHeader
        icon={BarChart3}
        title="Reports"
        subtitle="R1–R13 on screen, as PDF on the letterhead, or as Excel."
        crumbs={[{ label: 'Reports' }]}
      />
      <ProblemAlert error={q.error} className="mb-3" />
      <Section>
        <ul className="divide-y">
          {(q.data?.items ?? []).map((r) => {
            const usable = r.built && r.allowed;
            const inner = (
              <div className="flex items-center justify-between gap-3 py-3">
                <div>
                  <div className="font-medium">
                    <span className="mr-2 font-mono text-muted-foreground">
                      {r.code.toUpperCase()}
                    </span>
                    {r.title}
                    {r.legacyCode && (
                      <span className="ml-2 text-xs text-muted-foreground">({r.legacyCode})</span>
                    )}
                  </div>
                  <div className="text-sm text-muted-foreground">Grouped by {r.groupBy}</div>
                </div>
                {usable ? (
                  <ChevronRight className="size-4 text-muted-foreground" />
                ) : (
                  <StatusBadge tone="neutral">{r.built ? 'no access' : 'coming in P5'}</StatusBadge>
                )}
              </div>
            );
            return (
              <li key={r.code}>
                {usable ? (
                  <Link
                    href={`/reports/${r.code}`}
                    className="block rounded-md px-2 hover:bg-muted"
                  >
                    {inner}
                  </Link>
                ) : (
                  <div className="px-2 opacity-70">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      </Section>
    </>
  );
}
