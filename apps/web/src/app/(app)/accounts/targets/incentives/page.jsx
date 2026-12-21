'use client';

// Accounts › Targets › Incentives (BR-INC-06, user 21 Dec 2026): every customer with a monthly
// target in the date range, with the incentive earned; tick customers and post their credit notes.
import { businessDate, dec } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Search, Send, Target } from 'lucide-react';
import Link from 'next/link';
import { parseAsString, useQueryStates } from 'nuqs';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, qs } from '@/lib/api';
import { fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const monthStart = () => `${businessDate(new Date()).slice(0, 8)}01`;
const keyOf = (l) => `${l.brnch}|${l.serno}|${l.customerCode}`;

export default function TargetIncentivesPage() {
  const s = useSession();
  const qc = useQueryClient();
  const [f, setF] = useQueryStates({
    from: parseAsString.withDefault(monthStart()),
    to: parseAsString.withDefault(businessDate(new Date())),
  });
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const q = useQuery({
    queryKey: ['targets', 'incentives', f.from, f.to],
    queryFn: () => api(`/targets/incentives${qs({ dateFrom: f.from, dateTo: f.to })}`),
    enabled: !!f.from && !!f.to,
  });
  const canPay = s.can('incentive.commit');
  const payable = (l) => canPay && !l.noteSrlNo && l.monthOver && dec(l.amount).gt(0);
  const shown = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (q.data?.items ?? []).filter(
      (l) =>
        !t ||
        l.customerCode.toLowerCase().includes(t) ||
        (l.customerName ?? '').toLowerCase().includes(t),
    );
  }, [q.data, search]);
  const open = shown.filter(payable);
  const allPicked = open.length > 0 && open.every((l) => picked.has(keyOf(l)));
  const sel = (q.data?.items ?? []).filter((l) => picked.has(keyOf(l)));
  const selTotal = sel.reduce((a, l) => a.plus(dec(l.amount)), dec(0));
  const total = shown.reduce((a, l) => a.plus(dec(l.amount)), dec(0));
  const setRange = (k, v) => {
    setPicked(new Set());
    setF({ [k]: v });
  };
  const toggle = (k, on) =>
    setPicked((x) => {
      const n = new Set(x);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api('/targets/incentives/pay', {
        method: 'POST',
        body: {
          items: sel.map((l) => ({ brnch: l.brnch, serno: l.serno, customerCode: l.customerCode })),
        },
      });
      toast.success(`${r.notes} credit note(s) posted to the customers' ledgers`);
      setPicked(new Set());
      await qc.invalidateQueries({ queryKey: ['targets'] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={Target}
        title="Target incentives"
        subtitle="Customers with a monthly target in the date range and the incentive their achievement earns under the month's slab sheet. Tick the customers to pay once the month is over; each gets a credit note in the ledger."
        crumbs={[
          { label: 'Accounts' },
          { label: 'Targets', href: '/accounts/targets' },
          { label: 'Incentives' },
        ]}
      />
      <Section
        title="Customers"
        actions={<span className="font-semibold tabular-nums">{fmtPKR(total.toFixed(2))}</span>}
      >
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="ti-from">From</Label>
            <Input
              id="ti-from"
              type="date"
              value={f.from}
              onChange={(e) => e.target.value && setRange('from', e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ti-to">To</Label>
            <Input
              id="ti-to"
              type="date"
              value={f.to}
              onChange={(e) => e.target.value && setRange('to', e.target.value)}
            />
          </div>
          <div className="relative ml-auto w-full sm:w-72">
            <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="Search customers"
              placeholder="Search code or name"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <ProblemAlert error={q.error ?? error} className="mb-3" />
        {q.isLoading && <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />}
        {q.data &&
          (shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">No targets in this date range.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="w-8 py-2 pr-2">
                      {open.length > 0 && (
                        <Checkbox
                          aria-label="Select all shown"
                          checked={allPicked}
                          onCheckedChange={(on) =>
                            setPicked((x) => {
                              const n = new Set(x);
                              for (const l of open)
                                if (on) n.add(keyOf(l));
                                else n.delete(keyOf(l));
                              return n;
                            })
                          }
                        />
                      )}
                    </th>
                    <th className="py-2 pr-2">Customer</th>
                    <th className="py-2 pr-2">Month</th>
                    <th className="py-2 pr-2">Target #</th>
                    <th className="py-2 pr-2 text-right">Target t</th>
                    <th className="py-2 pr-2 text-right">Achieved t</th>
                    <th className="py-2 pr-2 text-right">%</th>
                    <th className="py-2 pr-2 text-right">Incentive</th>
                    <th className="py-2">Credit note</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l) => (
                    <tr key={keyOf(l)} className="border-b last:border-0">
                      <td className="py-2 pr-2">
                        {payable(l) && (
                          <Checkbox
                            aria-label={`Select ${l.customerCode} target ${l.serno}`}
                            checked={picked.has(keyOf(l))}
                            onCheckedChange={(on) => toggle(keyOf(l), !!on)}
                          />
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        <span className="font-mono text-xs">{l.customerCode}</span>{' '}
                        {l.customerName ?? ''}
                      </td>
                      <td className="py-2 pr-2 font-mono">{l.month}</td>
                      <td className="py-2 pr-2">
                        <Link
                          className="text-primary hover:underline"
                          href={`/accounts/targets/${l.brnch}/${l.serno}`}
                        >
                          {l.serno}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.qty)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.achievedTon)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{l.pct ?? '—'}</td>
                      <td className="py-2 pr-2 text-right font-medium tabular-nums">
                        {fmtPKR(l.amount)}
                      </td>
                      <td className="py-2">
                        {l.noteSrlNo ? (
                          <Link
                            className="text-primary hover:underline"
                            href={`/accounts/notes/${l.brnch}/C/${l.noteSrlNo}`}
                          >
                            CN {l.noteSrlNo}
                          </Link>
                        ) : l.monthOver ? (
                          '—'
                        ) : (
                          <span className="text-xs text-muted-foreground">month not over</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        {canPay && (
          <div className="mt-3 flex justify-end">
            <Button onClick={pay} disabled={busy || sel.length === 0}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              Post credit notes ({sel.length}) · {fmtPKR(selTotal.toFixed(2))}
            </Button>
          </div>
        )}
      </Section>
    </>
  );
}
