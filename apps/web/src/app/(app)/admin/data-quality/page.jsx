'use client';

// Admin › Data quality (TASKS P6-05, BR-DQ-01/02/03): cut-over checks on legacy + new rows of the
// user's branches, with the rows to fix and a CSV download. Read-only: customers are fixed in
// their own screen; legacy document dates by reviewed SQL with sign-off.
import { toCsv } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import { Download, Loader2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Flag } from '@/components/dashboard/widgets';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { cn } from '@/lib/utils';

const COLUMNS = [
  { key: 'brnch', header: 'Branch' },
  { key: 'key', header: 'Customer / document' },
  { key: 'name', header: 'Name / customer' },
  { key: 'field', header: 'Field' },
  { key: 'value', header: 'Value' },
  { key: 'problem', header: 'Problem' },
];

function CheckRows({ id, brnch, page, setPage }) {
  const [busy, setBusy] = useState(false);
  const pageSize = 50;
  const q = useQuery({
    queryKey: ['data-quality', id, brnch, page],
    queryFn: () => api(`/data-quality/${id}${qs({ brnch, page, pageSize })}`),
  });
  const download = async () => {
    setBusy(true);
    try {
      const all = await api(`/data-quality/${id}${qs({ brnch, page: 1, pageSize: 10000 })}`);
      // byte-order mark so Excel opens the UTF-8 file correctly
      const bom = String.fromCharCode(0xfeff);
      const blob = new Blob([bom + toCsv(all.items, COLUMNS)], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `data-quality-${id}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      toast.error(err.detail ?? err.message);
    } finally {
      setBusy(false);
    }
  };
  if (q.error) return <ProblemAlert error={q.error} />;
  if (!q.data) return <p className="text-sm text-muted-foreground">Checking…</p>;
  const d = q.data;
  const pages = Math.max(1, Math.ceil(d.total / pageSize));
  return (
    <Section
      title={d.check.title}
      icon={ShieldCheck}
      actions={
        <Button variant="outline" size="sm" onClick={download} disabled={busy || !d.total}>
          {busy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="size-4" aria-hidden="true" />
          )}
          CSV
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">
        {d.check.rule} · How to fix: {d.check.fix}
      </p>
      {d.total === 0 ? (
        <p className="text-sm">Nothing to fix.</p>
      ) : (
        <>
          <Table aria-label={d.check.title}>
            <TableHeader>
              <TableRow>
                {COLUMNS.map((c) => (
                  <TableHead key={c.key}>{c.header}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.items.map((r, i) => (
                <TableRow key={`${r.brnch}-${r.key}-${r.field}-${i}`}>
                  <TableCell>.{r.brnch}</TableCell>
                  <TableCell>
                    {r.link ? (
                      <Link href={r.link} className="text-primary hover:underline">
                        {r.key}
                      </Link>
                    ) : (
                      r.key
                    )}
                  </TableCell>
                  <TableCell className="max-w-48 truncate">{r.name}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{r.field}</TableCell>
                  <TableCell className="max-w-48 truncate font-mono text-xs">
                    {r.value ?? '—'}
                  </TableCell>
                  <TableCell className="min-w-40 whitespace-normal">{r.problem}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-3 flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {d.total} rows · page {page} of {pages}
            </span>
            <span className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </span>
          </div>
        </>
      )}
    </Section>
  );
}

export default function DataQualityPage() {
  const [f, setF] = useQueryStates({
    check: parseAsString.withDefault(''),
    page: parseAsInteger.withDefault(1),
  });
  const q = useQuery({
    queryKey: ['data-quality', 'summary'],
    queryFn: () => api('/data-quality?brnch=all'),
  });
  const checks = q.data?.checks ?? [];
  const active = f.check || checks.find((c) => c.count > 0)?.id || checks[0]?.id;
  return (
    <>
      <PageHeader
        title="Data quality"
        subtitle="Cut-over checks on legacy and new data of your branches (BR-DQ-01/02/03). Read-only: fix in the customer screen or by reviewed SQL."
        crumbs={[{ label: 'Admin' }, { label: 'Data quality' }]}
      />
      {q.error && <ProblemAlert error={q.error} />}
      {!q.data && !q.error && <p className="text-sm text-muted-foreground">Running checks…</p>}
      {q.data && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]">
          <Section title="Checks" icon={ShieldCheck} bodyClassName="p-2">
            <ul aria-label="Data quality checks">
              {checks.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setF({ check: c.id, page: 1 })}
                    aria-current={active === c.id ? 'true' : undefined}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-sm hover:bg-muted',
                      active === c.id && 'bg-muted font-semibold',
                    )}
                  >
                    <span className="flex-1">
                      {c.title}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {c.group} · {c.byBranch.map((b) => `.${b.brnch}: ${b.count}`).join(' · ')}
                      </span>
                    </span>
                    {c.count ? <Flag tone="warn">{c.count}</Flag> : <Flag tone="good">0</Flag>}
                  </button>
                </li>
              ))}
            </ul>
          </Section>
          {active && (
            <CheckRows
              id={active}
              brnch="all"
              page={f.page}
              setPage={(page) => setF({ check: active, page })}
            />
          )}
        </div>
      )}
    </>
  );
}
