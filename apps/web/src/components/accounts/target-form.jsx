'use client';

// Monthly target form (TASKS P4-04, BR-INC-02): month, date, working days, and per customer the
// target, addition and special tons, and the incentive in Rs per ton paid for each target reached
// (BR-INC-06). Used for a new target and to change one (lines are updated
// or added, never removed: set 0). City lines are kept as they are (Excel import to come).
import { businessDate, decOr, zTargetCreate, zTargetUpdate } from '@dcl/shared';
import { Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ProblemAlert, Section } from '@/components/common/page';
import { CustomerPicker } from '@/components/customers/customer-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { useSession } from '@/lib/session';

const blank = () => ({
  customer: null,
  qty: '',
  additionQty: '',
  specialQty: '',
  rate: '',
  additionRate: '',
  specialRate: '',
  locked: false,
});
const num = (v) => (v ? String(Number(v)) : '');

/** @param {{ target?: any }} p  existing target to change, or none for a new one */
export function TargetForm({ target }) {
  const s = useSession();
  const router = useRouter();
  const nextMonth = () => {
    const d = new Date();
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    return `${m.getUTCFullYear()}${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const [h, setH] = useState({
    month: target?.month ?? nextMonth(),
    date: target?.date ?? businessDate(new Date()),
    workDays: target?.workDays ? String(target.workDays) : '',
    remarks: target?.remarks ?? '',
  });
  const [lines, setLines] = useState(
    target
      ? target.lines.map((l) => ({
          customer: { customerCode: l.customerCode, customerName: l.customerName },
          qty: String(Number(l.qty)),
          additionQty: l.additionQty ? String(Number(l.additionQty)) : '',
          specialQty: l.specialQty ? String(Number(l.specialQty)) : '',
          rate: num(l.rate),
          additionRate: num(l.additionRate),
          specialRate: num(l.specialRate),
          locked: true, // existing line: customer fixed, figures editable
        }))
      : [blank()],
  );
  const [errors, setErrors] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (i, k, v) => setLines((x) => x.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((t, l) => t.plus(decOr(l.qty)), decOr(0));

  const save = async (e) => {
    e.preventDefault();
    const body = {
      ...(target ? { rowVer: target.rowVer } : { month: h.month }),
      date: h.date,
      workDays: h.workDays ? Number(h.workDays) : null,
      remarks: h.remarks || null,
      lines: lines
        .filter((l) => l.customer)
        .map((l) => ({
          customerCode: l.customer.customerCode,
          qty: l.qty,
          additionQty: l.additionQty || null,
          specialQty: l.specialQty || null,
          rate: l.rate || null,
          additionRate: l.additionRate || null,
          specialRate: l.specialRate || null,
        })),
    };
    const parsed = (target ? zTargetUpdate : zTargetCreate).safeParse(body);
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((i) => `${i.path.join(' › ')}: ${i.message}`));
      return;
    }
    setErrors([]);
    setBusy(true);
    setError(null);
    try {
      const r = target
        ? await api(`/targets/${target.brnch}/${target.serno}`, {
            method: 'PUT',
            body: parsed.data,
          })
        : await api('/targets', { method: 'POST', body: parsed.data });
      toast.success(`Target ${r.serno} saved`);
      router.push(`/accounts/targets/${r.brnch}/${r.serno}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <Section title="Month">
        <ProblemAlert error={error} className="mb-3" />
        {errors.length > 0 && (
          <ul role="alert" className="mb-3 list-disc pl-5 text-sm text-danger">
            {errors.slice(0, 8).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="tg-month">Target month (YYYYMM)</Label>
            <Input
              id="tg-month"
              className="font-mono"
              maxLength={6}
              value={h.month}
              disabled={!!target}
              onChange={(e) => setH((x) => ({ ...x, month: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tg-date">Date</Label>
            <Input
              id="tg-date"
              type="date"
              value={h.date}
              onChange={(e) => setH((x) => ({ ...x, date: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tg-wd">Working days</Label>
            <Input
              id="tg-wd"
              inputMode="numeric"
              value={h.workDays}
              onChange={(e) => setH((x) => ({ ...x, workDays: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tg-rem">Remarks</Label>
            <Input
              id="tg-rem"
              maxLength={200}
              value={h.remarks}
              onChange={(e) => setH((x) => ({ ...x, remarks: e.target.value }))}
            />
          </div>
        </div>
      </Section>
      <Section
        title={`Customers · ${fmtQty(total.toFixed(3))} t`}
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setLines((x) => [...x, blank()])}
          >
            <Plus className="size-4" /> Add customer
          </Button>
        }
      >
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div
              key={i}
              className="grid items-end gap-2 sm:grid-cols-3 lg:grid-cols-[1fr_repeat(6,100px)_auto]"
            >
              <div className="space-y-1 sm:col-span-3 lg:col-span-1">
                <Label htmlFor={`tl-c-${i}`}>Customer {i + 1}</Label>
                {l.locked ? (
                  <div
                    id={`tl-c-${i}`}
                    className="flex h-9 items-center rounded-md border bg-muted px-3 text-sm"
                  >
                    <span className="font-mono">{l.customer.customerCode}</span>&nbsp;
                    {l.customer.customerName ?? ''}
                  </div>
                ) : (
                  <CustomerPicker
                    id={`tl-c-${i}`}
                    label={`Customer ${i + 1}`}
                    brnch={s.branch}
                    value={l.customer}
                    onChange={(c) => set(i, 'customer', c)}
                  />
                )}
              </div>
              {[
                ['qty', 'Target (t)'],
                ['additionQty', 'Addition (t)'],
                ['specialQty', 'Special (t)'],
                ['rate', 'Normal Rs/t'],
                ['additionRate', 'Addition Rs/t'],
                ['specialRate', 'Special Rs/t'],
              ].map(([k, label]) => (
                <div key={k} className="space-y-1">
                  <Label htmlFor={`tl-${k}-${i}`}>{label}</Label>
                  <Input
                    id={`tl-${k}-${i}`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={l[k]}
                    onChange={(e) => set(i, k, e.target.value)}
                  />
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove customer ${i + 1}`}
                disabled={l.locked || lines.length === 1}
                onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
        </div>
        {target && (
          <p className="mt-3 text-xs text-muted-foreground">
            Saved customers stay on the target: set their target to 0 to drop them.
          </p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Incentive (Rs per ton): each target reached pays its rate on all tons of the month, the
          rates added together. After the month ends it is posted to the customer&apos;s ledger as a
          credit note.
        </p>
      </Section>
      <div className="flex justify-end">
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
          target
        </Button>
      </div>
    </form>
  );
}
