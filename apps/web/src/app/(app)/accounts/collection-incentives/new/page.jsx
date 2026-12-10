'use client';

// New collection incentive run (BR-INC-04): choose the period, load the dealers' collections from
// the BRVs, tick the dealers of the deal and enter the booking rate and incentive per ton (and
// money that belongs to another period). The figures are worked out live as on Marketing's sheet.
import { businessDate, collectionIncentive, dec, zCollectionIncRun } from '@dcl/shared';
import { HandCoins, Loader2, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api, qs } from '@/lib/api';
import { fmtPKR } from '@/lib/format';

const NUM = /^\d+(\.\d{1,2})?$/;
const calc = (r) =>
  NUM.test(r.bookingRate) && NUM.test(r.ratePerTon) && (!r.adjustment || NUM.test(r.adjustment))
    ? collectionIncentive({ ...r, adjustment: r.adjustment || 0 })
    : null;

export default function NewCollectionIncentivePage() {
  const router = useRouter();
  const today = businessDate(new Date());
  const [period, setPeriod] = useState({ dateFrom: '', dateTo: today });
  const [rows, setRows] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setError(null);
    setLoading(true);
    try {
      const r = await api(`/collection-incentives/collections${qs(period)}`);
      setRows(
        r.items.map((x) => ({
          ...x,
          pick: false,
          adjustment: '',
          bookingRate: x.bookingRate ? String(Number(x.bookingRate)) : '',
          ratePerTon: '',
          remarks: '',
        })),
      );
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };
  const set = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const picked = (rows ?? []).filter((r) => r.pick);
  const total = picked.reduce(
    (a, r) => {
      const c = calc(r);
      return c ? { qty: a.qty.plus(c.qty), amount: a.amount.plus(c.amount) } : a;
    },
    { qty: dec(0), amount: dec(0) },
  );

  const save = async () => {
    setError(null);
    const body = {
      ...period,
      remarks: remarks.trim() || null,
      lines: picked.map((r) => ({
        customerCode: r.customerCode,
        bookingRate: r.bookingRate,
        ratePerTon: r.ratePerTon,
        adjustment: r.adjustment || null,
        remarks: r.remarks.trim() || null,
      })),
    };
    const v = zCollectionIncRun.safeParse(body);
    if (!v.success) {
      setError({ message: v.error.issues.map((i) => i.message).join(' · ') });
      return;
    }
    setBusy(true);
    try {
      const run = await api('/collection-incentives', { method: 'POST', body: v.data });
      toast.success(`Run CIN ${run.runNo} saved as draft`);
      router.push(`/accounts/collection-incentives/${run.brnch}/${run.runNo}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={HandCoins}
        title="New collection incentive run"
        subtitle="Incentive qty = net collection ÷ booking rate; incentive = qty × rate per ton."
        crumbs={[
          { label: 'Accounts' },
          { label: 'Collection incentives', href: '/accounts/collection-incentives' },
          { label: 'New' },
        ]}
      />
      <Section title="Collection period">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="ci-from">From</Label>
            <Input
              id="ci-from"
              type="date"
              value={period.dateFrom}
              onChange={(e) => setPeriod({ ...period, dateFrom: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ci-to">To</Label>
            <Input
              id="ci-to"
              type="date"
              max={today}
              value={period.dateTo}
              onChange={(e) => setPeriod({ ...period, dateTo: e.target.value })}
            />
          </div>
          <Button
            variant="outline"
            onClick={load}
            disabled={loading || !period.dateFrom || !period.dateTo}
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            Load collections
          </Button>
        </div>
        <ProblemAlert error={error} className="mt-3" />
      </Section>

      {rows && (
        <Section title={`Dealers with collection (${rows.length})`} className="mt-4">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No verified BRVs in this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2" />
                    <th className="py-2 pr-2">Dealer</th>
                    <th className="py-2 pr-2 text-right">Collection</th>
                    <th className="py-2 pr-2 text-right">Cheque returns</th>
                    <th className="py-2 pr-2 text-right">Before / after</th>
                    <th className="py-2 pr-2 text-right">Net collection</th>
                    <th className="py-2 pr-2 text-right">Booking rate</th>
                    <th className="py-2 pr-2 text-right">Incentive qty</th>
                    <th className="py-2 pr-2 text-right">Rate / ton</th>
                    <th className="py-2 text-right">Incentive</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const c = r.pick ? calc(r) : null;
                    const label = `${r.customerCode} ${r.customerName ?? ''}`.trim();
                    return (
                      <tr key={r.customerCode} className="border-b last:border-0 align-top">
                        <td className="py-2 pr-2">
                          <Checkbox
                            checked={r.pick}
                            onCheckedChange={(v) => set(i, 'pick', !!v)}
                            aria-label={`Include ${label}`}
                          />
                        </td>
                        <td className="py-2 pr-2">
                          <div className="font-mono text-xs">{r.customerCode}</div>
                          <div>{r.customerName}</div>
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {fmtPKR(r.collection)}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(r.returns)}</td>
                        <td className="py-2 pr-2">
                          <Input
                            aria-label={`Before / after for ${r.customerCode}`}
                            inputMode="decimal"
                            className="h-8 w-32 text-right"
                            disabled={!r.pick}
                            value={r.adjustment}
                            onChange={(e) => set(i, 'adjustment', e.target.value)}
                          />
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {c ? fmtPKR(c.net) : '—'}
                        </td>
                        <td className="py-2 pr-2">
                          <Input
                            aria-label={`Booking rate for ${r.customerCode}`}
                            inputMode="decimal"
                            className="h-8 w-28 text-right"
                            disabled={!r.pick}
                            value={r.bookingRate}
                            onChange={(e) => set(i, 'bookingRate', e.target.value)}
                          />
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {c ? fmtPKR(c.qty) : '—'}
                        </td>
                        <td className="py-2 pr-2">
                          <Input
                            aria-label={`Rate per ton for ${r.customerCode}`}
                            inputMode="decimal"
                            className="h-8 w-24 text-right"
                            disabled={!r.pick}
                            value={r.ratePerTon}
                            onChange={(e) => set(i, 'ratePerTon', e.target.value)}
                          />
                        </td>
                        <td className="py-2 text-right font-medium tabular-nums">
                          {c ? fmtPKR(c.amount) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t font-semibold">
                    <td colSpan={7} className="py-2 pr-2 text-right">
                      Total ({picked.length} dealers)
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">
                      {fmtPKR(total.qty.toFixed(2))}
                    </td>
                    <td />
                    <td className="py-2 text-right tabular-nums">
                      {fmtPKR(total.amount.toFixed(2))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <div className="mt-4 space-y-1.5">
            <Label htmlFor="ci-remarks">Remarks</Label>
            <Textarea
              id="ci-remarks"
              rows={2}
              maxLength={400}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={save} disabled={busy || picked.length === 0}>
              {busy && <Loader2 className="size-4 animate-spin" />} Save draft run
            </Button>
          </div>
        </Section>
      )}
    </>
  );
}
