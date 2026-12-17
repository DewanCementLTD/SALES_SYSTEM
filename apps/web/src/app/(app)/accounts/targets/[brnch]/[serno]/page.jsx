'use client';

// One target (TASKS P4-04, BR-INC-02): achievement of the month per customer (target, addition,
// special) and per city, from the invoices of that month.
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Pencil, Target } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Fragment, useState } from 'react';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { fmtDate, fmtQty } from '@/lib/format';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const pctTone = (p) =>
  p === null || p === undefined
    ? 'text-muted-foreground'
    : Number(p) >= 100
      ? 'text-success'
      : Number(p) >= 75
        ? 'text-warning'
        : 'text-danger';
const Pct = ({ v }) => (
  <span className={cn('tabular-nums font-medium', pctTone(v))}>{v ? `${v}%` : '—'}</span>
);

export default function TargetPage() {
  const { brnch, serno } = useParams();
  const s = useSession();
  const [open, setOpen] = useState({});
  const t = useQuery({
    queryKey: ['targets', 'detail', Number(brnch), serno],
    queryFn: () => api(`/targets/${brnch}/${serno}`),
  });
  const a = useQuery({
    queryKey: ['targets', 'achievement', Number(brnch), serno],
    queryFn: () => api(`/targets/${brnch}/${serno}/achievement`),
    enabled: !!t.data?.month,
  });
  const tg = t.data;
  const ach = a.data;
  return (
    <>
      <PageHeader
        icon={Target}
        title={`Target ${serno}${tg?.month ? ` · ${tg.month}` : ''}`}
        subtitle={
          tg
            ? `${fmtDate(tg.date)}${tg.workDays ? ` · ${tg.workDays} working days` : ''}${tg.remarks ? ` · ${tg.remarks}` : ''}`
            : ''
        }
        crumbs={[
          { label: 'Accounts' },
          { label: 'Targets', href: '/accounts/targets' },
          { label: serno },
        ]}
        actions={
          tg &&
          !tg.customerCode &&
          s.can('target.update') && (
            <Button variant="outline" asChild>
              <Link href={`/accounts/targets/${brnch}/${serno}/edit`}>
                <Pencil className="size-4" /> Change
              </Link>
            </Button>
          )
        }
      />
      <ProblemAlert error={t.error ?? a.error} className="mb-3" />
      {ach && (
        <Section
          title={`Achievement (${ach.basis === 'INVOICE' ? 'invoiced' : 'DOs issued'}) ${fmtDate(ach.from)} – ${fmtDate(ach.to)}: ${fmtQty(ach.achievedTon)} of ${fmtQty(ach.qty)} t`}
          actions={<Pct v={ach.pct} />}
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 font-medium">Customer / city</th>
                <th className="py-2 text-right font-medium">Target</th>
                <th className="py-2 text-right font-medium">
                  {ach.basis === 'INVOICE' ? 'Invoiced' : 'DO issued'}
                </th>
                <th className="py-2 text-right font-medium">%</th>
                <th className="py-2 text-right font-medium">Addition</th>
                <th className="py-2 text-right font-medium">%</th>
                <th className="py-2 text-right font-medium">Special</th>
                <th className="py-2 text-right font-medium">%</th>
              </tr>
            </thead>
            <tbody>
              {ach.lines.map((l) => (
                <Fragment key={l.customerCode}>
                  <tr className="border-b">
                    <td className="py-2">
                      {l.areas.length > 0 ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:underline"
                          aria-expanded={!!open[l.customerCode]}
                          onClick={() =>
                            setOpen((x) => ({ ...x, [l.customerCode]: !x[l.customerCode] }))
                          }
                        >
                          {open[l.customerCode] ? (
                            <ChevronDown className="size-4" />
                          ) : (
                            <ChevronRight className="size-4" />
                          )}
                          <span className="font-mono">{l.customerCode}</span> {l.customerName ?? ''}
                        </button>
                      ) : (
                        <>
                          <span className="font-mono">{l.customerCode}</span> {l.customerName ?? ''}
                        </>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">{fmtQty(l.qty)}</td>
                    <td className="py-2 text-right tabular-nums">{fmtQty(l.achievedTon)}</td>
                    <td className="py-2 text-right">
                      <Pct v={l.pct} />
                    </td>
                    <td className="py-2 text-right tabular-nums">{fmtQty(l.additionQty)}</td>
                    <td className="py-2 text-right">
                      <Pct v={l.pctAddition} />
                    </td>
                    <td className="py-2 text-right tabular-nums">{fmtQty(l.specialQty)}</td>
                    <td className="py-2 text-right">
                      <Pct v={l.pctSpecial} />
                    </td>
                  </tr>
                  {open[l.customerCode] &&
                    l.areas.map((x) => (
                      <tr key={x.areaCd} className="border-b bg-muted/40 text-muted-foreground">
                        <td className="py-1.5 pl-8">
                          {x.cityName ?? 'City'} <span className="font-mono">({x.areaCd})</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{fmtQty(x.qty)}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtQty(x.achievedTon)}</td>
                        <td className="py-1.5 text-right">
                          <Pct v={x.pct} />
                        </td>
                        <td colSpan={4} />
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </Section>
      )}
      {tg?.customerCode && (
        <Section title="Old layout">
          <p className="text-sm text-muted-foreground">
            Legacy target of one customer ({tg.customerCode} {tg.customerName ?? ''}):{' '}
            {fmtQty(tg.qty)} t.
          </p>
        </Section>
      )}
    </>
  );
}
