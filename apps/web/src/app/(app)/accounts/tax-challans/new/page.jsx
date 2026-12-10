'use client';

// Income tax form / Sales tax form (BR-TWH-04): the customer e-mails the tax challan; here its
// details are recorded against the customer's BRVs whose tax is still outstanding. Saving posts
// one withholding-tax credit note to the customer's ledger at once and marks those BRVs' tax as
// received in the tax withheld register.
import { TAX_KINDS, businessDate, dec, zTaxChallan } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import { FileCheck2, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { parseAsString, useQueryStates } from 'nuqs';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { CustomerPicker } from '@/components/customers/customer-picker';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, qs } from '@/lib/api';
import { fmtDate, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

const NUM = /^\d+(\.\d{1,2})?$/;

export default function TaxChallanFormPage() {
  const s = useSession();
  const router = useRouter();
  const [f] = useQueryStates({
    kind: parseAsString.withDefault('IT'),
    customer: parseAsString.withDefault(''),
  });
  const kind = f.kind === 'ST' ? 'ST' : 'IT';
  const label = TAX_KINDS[kind];
  const today = businessDate(new Date());
  const [customer, setCustomer] = useState(
    f.customer ? { customerCode: f.customer, customerName: null } : null,
  );
  const [head, setHead] = useState({ challanNo: '', challanDate: today, remarks: '' });
  const [rows, setRows] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const code = customer?.customerCode;
  const open = useQuery({
    queryKey: ['tax-withheld', 'open', kind, code],
    queryFn: () =>
      api(`/tax-withheld${qs({ customer: code, kind, status: 'OPEN', pageSize: 200 })}`),
    enabled: !!code,
  });
  const entries = open.data?.items ?? [];
  const pick = (e, on) =>
    setRows((r) => ({ ...r, [e.twId]: on ? { amount: String(Number(e.outstanding)) } : null }));
  const picked = entries.filter((e) => rows[e.twId]);
  const total = picked.reduce(
    (a, e) => (NUM.test(rows[e.twId].amount) ? a.plus(dec(rows[e.twId].amount)) : a),
    dec(0),
  );

  const save = async () => {
    setError(null);
    const body = {
      taxKind: kind,
      customerCode: code ?? '',
      challanNo: head.challanNo,
      challanDate: head.challanDate,
      remarks: head.remarks.trim() || null,
      lines: picked.map((e) => ({ twId: e.twId, amount: rows[e.twId].amount })),
    };
    const v = zTaxChallan.safeParse(body);
    if (!v.success) {
      setError({ message: v.error.issues.map((i) => i.message).join(' · ') });
      return;
    }
    setBusy(true);
    try {
      const ch = await api('/tax-challans', { method: 'POST', body: v.data });
      toast.success(
        `Challan ${ch.challanNo} recorded — credit note ${ch.noteSrlNo} posted to the ledger`,
      );
      router.push(
        `/accounts/tax-challans/${ch.brnch}/${ch.taxKind}/${encodeURIComponent(ch.challanNo)}`,
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={FileCheck2}
        title={`${label} form`}
        subtitle={`Record the ${label.toLowerCase()} challan the customer sent against the BRVs it covers. The customer's ledger is credited at once.`}
        crumbs={[
          { label: 'Accounts' },
          { label: 'Tax challans', href: '/accounts/tax-challans' },
          { label: `${label} form` },
        ]}
      />
      <Section title="Challan">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5 lg:col-span-2">
            <Label htmlFor="ch-cust">Customer</Label>
            <CustomerPicker
              id="ch-cust"
              brnch={s.branch}
              value={customer}
              onChange={(c) => {
                setCustomer(c);
                setRows({});
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ch-no">Challan no. (CPR)</Label>
            <Input
              id="ch-no"
              maxLength={60}
              value={head.challanNo}
              onChange={(e) => setHead({ ...head, challanNo: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ch-date">Challan date</Label>
            <Input
              id="ch-date"
              type="date"
              max={today}
              value={head.challanDate}
              onChange={(e) => setHead({ ...head, challanDate: e.target.value })}
            />
          </div>
          <div className="space-y-1.5 md:col-span-2 lg:col-span-4">
            <Label htmlFor="ch-rem">Remarks</Label>
            <Input
              id="ch-rem"
              maxLength={400}
              value={head.remarks}
              onChange={(e) => setHead({ ...head, remarks: e.target.value })}
            />
          </div>
        </div>
      </Section>

      {code && (
        <Section title={`BRVs with ${label.toLowerCase()} outstanding`} className="mt-4">
          <ProblemAlert error={open.error} className="mb-3" />
          {open.isLoading ? (
            <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />
          ) : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No {label.toLowerCase()} outstanding for this customer.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2" />
                    <th className="py-2 pr-2">Document</th>
                    <th className="py-2 pr-2">Date</th>
                    <th className="py-2 pr-2 text-right">Withheld</th>
                    <th className="py-2 pr-2 text-right">Already received</th>
                    <th className="py-2 pr-2 text-right">Outstanding</th>
                    <th className="py-2 text-right">On this challan</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const doc = [e.docType, e.docNo].filter(Boolean).join(' ') || `#${e.twId}`;
                    return (
                      <tr key={e.twId} className="border-b last:border-0">
                        <td className="py-2 pr-2">
                          <Checkbox
                            checked={!!rows[e.twId]}
                            onCheckedChange={(v) => pick(e, !!v)}
                            aria-label={`Include ${doc}`}
                          />
                        </td>
                        <td className="py-2 pr-2 font-mono">{doc}</td>
                        <td className="py-2 pr-2">{fmtDate(e.date)}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(e.amount)}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {fmtPKR(e.certReceived)}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {fmtPKR(e.outstanding)}
                        </td>
                        <td className="py-2 text-right">
                          <Input
                            aria-label={`Tax on the challan for ${doc}`}
                            inputMode="decimal"
                            className="ml-auto h-8 w-32 text-right"
                            disabled={!rows[e.twId]}
                            value={rows[e.twId]?.amount ?? ''}
                            onChange={(ev) =>
                              setRows((r) => ({ ...r, [e.twId]: { amount: ev.target.value } }))
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t font-semibold">
                    <td colSpan={6} className="py-2 pr-2 text-right">
                      Challan total ({picked.length} BRVs)
                    </td>
                    <td className="py-2 text-right tabular-nums">{fmtPKR(total.toFixed(2))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Section>
      )}
      <ProblemAlert error={error} className="mt-3" />
      <div className="mt-4 flex items-center justify-end gap-3">
        <p className="text-xs text-muted-foreground">
          Saving posts a withholding-tax credit note to the customer&apos;s ledger.
        </p>
        <Button onClick={save} disabled={busy || picked.length === 0 || !s.can('note.create')}>
          {busy && <Loader2 className="size-4 animate-spin" />} Record challan
        </Button>
      </div>
    </>
  );
}
