'use client';

// New deal sheet (BR-INC-07): month, and per product the booking rate (Rs per ton, turns the net
// collection into tons) and the collection slabs (minimum net collection → Rs per bag).
import { zDealSheet } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import { BadgePercent, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api } from '@/lib/api';
import { qk } from '@/lib/query-keys';
import { useSession } from '@/lib/session';

const blankSlab = () => ({ minCollection: '', ratePerBag: '' });
const blankProduct = () => ({ productCode: '', bookingRate: '', slabs: [blankSlab()] });
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export default function NewDealSheetPage() {
  const s = useSession();
  const router = useRouter();
  const [h, setH] = useState({ month: thisMonth(), remarks: '' });
  const [products, setProducts] = useState([blankProduct()]);
  const [errors, setErrors] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const lookups = useQuery({
    queryKey: qk.lookups(s.branch, 'product-codes'),
    queryFn: () => api(`/lookups?types=product-codes&brnch=${s.branch}`),
  });
  const setP = (i, k, v) => setProducts((x) => x.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const setSlab = (i, n, k, v) =>
    setProducts((x) =>
      x.map((p, j) =>
        j === i ? { ...p, slabs: p.slabs.map((sl, m) => (m === n ? { ...sl, [k]: v } : sl)) } : p,
      ),
    );

  const save = async (e) => {
    e.preventDefault();
    const parsed = zDealSheet.safeParse({
      month: h.month,
      remarks: h.remarks || null,
      products,
    });
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((i) => `${i.path.join(' › ')}: ${i.message}`));
      return;
    }
    setErrors([]);
    setBusy(true);
    setError(null);
    try {
      const r = await api('/deal-incentives', { method: 'POST', body: parsed.data });
      toast.success(`Deal sheet DIN ${r.sheetNo} saved`);
      router.push(`/accounts/deal-incentives/${r.brnch}/${r.sheetNo}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={BadgePercent}
        title="New deal sheet"
        subtitle="Offered for one month to all customers. A customer's net collection of a product (BRVs applied to its confirmed OCs, less cheque returns) picks the one highest slab reached."
        crumbs={[
          { label: 'Accounts' },
          { label: 'Deal incentives', href: '/accounts/deal-incentives' },
          { label: 'New' },
        ]}
      />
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
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="ds-month">Deal month (YYYYMM)</Label>
              <Input
                id="ds-month"
                className="font-mono"
                maxLength={6}
                value={h.month}
                onChange={(e) => setH((x) => ({ ...x, month: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ds-rem">Remarks</Label>
              <Input
                id="ds-rem"
                maxLength={400}
                value={h.remarks}
                onChange={(e) => setH((x) => ({ ...x, remarks: e.target.value }))}
              />
            </div>
          </div>
        </Section>
        {products.map((p, i) => (
          <Section
            key={i}
            title={`Product ${i + 1}`}
            actions={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove product ${i + 1}`}
                disabled={products.length === 1}
                onClick={() => setProducts((x) => x.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" /> Remove
              </Button>
            }
          >
            <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
              <div className="space-y-1.5">
                <Label htmlFor={`ds-p-${i}`}>Product</Label>
                <Select value={p.productCode} onValueChange={(v) => setP(i, 'productCode', v)}>
                  <SelectTrigger id={`ds-p-${i}`} className="w-full">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {(lookups.data?.['product-codes'] ?? [])
                      .filter((o) => o.active)
                      .map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.value} · {o.label}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`ds-br-${i}`}>Booking rate (Rs/ton)</Label>
                <Input
                  id={`ds-br-${i}`}
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  value={p.bookingRate}
                  onChange={(e) => setP(i, 'bookingRate', e.target.value)}
                />
              </div>
            </div>
            <div className="mt-3 space-y-2">
              <span className="text-sm font-medium">Slabs</span>
              {p.slabs.map((sl, n) => (
                <div key={n} className="grid grid-cols-[1fr_160px_auto] items-end gap-2">
                  <div className="space-y-1">
                    <Label htmlFor={`ds-mc-${i}-${n}`}>Net collection from (Rs)</Label>
                    <Input
                      id={`ds-mc-${i}-${n}`}
                      inputMode="decimal"
                      className="text-right tabular-nums"
                      value={sl.minCollection}
                      onChange={(e) => setSlab(i, n, 'minCollection', e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`ds-rb-${i}-${n}`}>Rs per bag</Label>
                    <Input
                      id={`ds-rb-${i}-${n}`}
                      inputMode="decimal"
                      className="text-right tabular-nums"
                      value={sl.ratePerBag}
                      onChange={(e) => setSlab(i, n, 'ratePerBag', e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove slab ${n + 1} of product ${i + 1}`}
                    disabled={p.slabs.length === 1}
                    onClick={() =>
                      setP(
                        i,
                        'slabs',
                        p.slabs.filter((_, m) => m !== n),
                      )
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setP(i, 'slabs', [...p.slabs, blankSlab()])}
              >
                <Plus className="size-4" /> Add slab
              </Button>
            </div>
          </Section>
        ))}
        <div className="flex justify-between">
          <Button
            type="button"
            variant="outline"
            onClick={() => setProducts((x) => [...x, blankProduct()])}
          >
            <Plus className="size-4" /> Add product
          </Button>
          <Button type="submit" disabled={busy || !s.can('incentive.run')}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
            deal sheet
          </Button>
        </div>
      </form>
    </>
  );
}
