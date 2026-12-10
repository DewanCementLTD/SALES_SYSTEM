'use client';

// Income tax form / Sales tax form (BR-TWH-04): the customer e-mails the tax challan for the tax it
// kept back on a BRV. Enter the BRV number: its entry in Tax withheld is shown; saving posts a
// withholding-tax credit note to the customer's ledger at once and marks that entry received.
import { TAX_KINDS, businessDate, zTaxReceived } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCheck2, Loader2, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { parseAsString, useQueryStates } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const STATUS = {
  PENDING: ['warning', 'pending'],
  PARTIAL: ['info', 'part received'],
  RECEIVED: ['success', 'received'],
  REVERSED: ['neutral', 'reversed'],
};

export default function TaxFormPage() {
  const s = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const [f, setF] = useQueryStates({
    kind: parseAsString.withDefault('IT'),
    brv: parseAsString.withDefault(''),
  });
  const kind = f.kind === 'ST' ? 'ST' : 'IT';
  const label = TAX_KINDS[kind];
  const today = businessDate(new Date());
  const [brvInput, setBrvInput] = useState(f.brv);
  const [v, setV] = useState({ receivedDate: today, amount: '', remarks: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const found = useQuery({
    queryKey: ['tax-withheld', 'brv', kind, f.brv],
    queryFn: () => api(`/tax-withheld${qs({ brv: f.brv, kind })}`),
    enabled: /^\d{1,12}$/.test(f.brv),
  });
  const entries = (found.data?.items ?? []).filter((e) => e.challanStatus !== 'REVERSED');
  const entry = entries.find((e) => Number(e.outstanding) > 0) ?? entries[0] ?? null;
  const open = entry && Number(entry.outstanding) > 0;

  const find = (e) => {
    e.preventDefault();
    setError(null);
    setErrors({});
    setV((x) => ({ ...x, amount: '' }));
    setF({ brv: brvInput.trim() });
  };

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    const body = {
      taxKind: kind,
      brvNo: f.brv,
      receivedDate: v.receivedDate,
      amount: v.amount || (entry ? String(Number(entry.outstanding)) : ''),
      remarks: v.remarks.trim() || null,
    };
    const p = zTaxReceived.safeParse(body);
    if (!p.success) {
      setErrors(Object.fromEntries(p.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const r = await api('/tax-withheld/received', { method: 'POST', body: p.data });
      toast.success(
        `${label} on BRV ${f.brv} received — credit note ${r.noteSrlNo} posted to the ledger`,
      );
      await qc.invalidateQueries({ queryKey: ['tax-withheld'] });
      router.push(`/accounts/tax-withheld${qs({ brv: f.brv })}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const err = (k) => (errors[k] ? <p className="text-xs text-danger">{errors[k]}</p> : null);

  return (
    <>
      <PageHeader
        icon={FileCheck2}
        title={`${label} form`}
        subtitle={`The customer sent the challan for the ${label.toLowerCase()} kept back on a BRV. Enter the BRV number; saving credits the customer's ledger and marks the tax received.`}
        crumbs={[
          { label: 'Accounts' },
          { label: 'Tax withheld', href: '/accounts/tax-withheld' },
          { label: `${label} form` },
        ]}
      />
      <Section title="BRV">
        <form onSubmit={find} className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="tf-brv">BRV no.</Label>
            <Input
              id="tf-brv"
              inputMode="numeric"
              maxLength={12}
              className="w-48 font-mono"
              value={brvInput}
              onChange={(e) => setBrvInput(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" disabled={!brvInput.trim()}>
            <Search className="size-4" /> Find
          </Button>
        </form>
        <ProblemAlert error={found.error} className="mt-3" />
        {found.isFetching && <Loader2 className="mt-3 size-5 animate-spin" aria-label="Loading" />}
        {found.data && !entry && (
          <p className="mt-3 text-sm text-muted-foreground">
            No {label.toLowerCase()} was kept back on BRV {f.brv}.
          </p>
        )}
        {entry && (
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted-foreground">Customer</dt>
              <dd>
                {entry.customerCode} {entry.customerName ?? ''}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">BRV date</dt>
              <dd>{fmtDate(entry.date)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{label} withheld</dt>
              <dd className="tabular-nums">{fmtPKR(entry.amount)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Outstanding</dt>
              <dd className="tabular-nums">{fmtPKR(entry.outstanding)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Challan</dt>
              <dd>
                <StatusBadge tone={STATUS[entry.challanStatus]?.[0] ?? 'neutral'}>
                  {STATUS[entry.challanStatus]?.[1] ?? ''}
                </StatusBadge>
              </dd>
            </div>
          </dl>
        )}
      </Section>

      {open && (
        <Section title="Tax received" className="mt-4">
          <form onSubmit={save} noValidate className="space-y-3">
            <ProblemAlert error={error} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="tf-date">Date</Label>
                <Input
                  id="tf-date"
                  type="date"
                  max={today}
                  value={v.receivedDate}
                  onChange={(e) => setV({ ...v, receivedDate: e.target.value })}
                />
                {err('receivedDate')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tf-amount">{label} (PKR)</Label>
                <Input
                  id="tf-amount"
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  placeholder={String(Number(entry.outstanding))}
                  value={v.amount}
                  onChange={(e) => setV({ ...v, amount: e.target.value })}
                />
                {err('amount')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tf-rem">Remarks</Label>
                <Input
                  id="tf-rem"
                  maxLength={400}
                  value={v.remarks}
                  onChange={(e) => setV({ ...v, remarks: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-3">
              <p className="text-xs text-muted-foreground">
                Saving posts a withholding-tax credit note to the customer&apos;s ledger.
              </p>
              <Button type="submit" disabled={busy || !s.can('note.create')}>
                {busy && <Loader2 className="size-4 animate-spin" />} Save
              </Button>
            </div>
          </form>
        </Section>
      )}
    </>
  );
}
