'use client';

// New deal sheet (BR-INC-07): month, and per product the collection slabs (minimum net collection →
// Rs per bag). The tons come from the OCs the BRVs are applied to (their net booking price per ton).
import { businessDate, zDealSheet } from '@dcl/shared';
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
const blankProduct = () => ({ productCode: '', slabs: [blankSlab()] });
const today = () => businessDate(new Date());

export default function NewDealSheetPage() {
  const s = useSession();
  const router = useRouter();
  const [h, setH] = useState(() => ({ validFrom: today(), validTo: today(), remarks: '' }));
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
      validFrom: h.validFrom,
      validTo: h.validTo,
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
        subtitle="Offered to all customers from the valid-from to the valid-to date. A customer's net collection of a product (BRVs applied to its confirmed OCs, less sales tax paid by the customer and cheque returns; tons at each OC's booking price) picks the one highest slab reached."
        crumbs={[
          { label: 'Accounts' },
          { label: 'Deal incentives', href: '/accounts/deal-incentives' },
          { label: 'New' },
        ]}
      />
      <form onSubmit={save} noValidate className="space-y-4">
        <Section title="Deal period">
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
              <Label htmlFor="ds-from">Valid from</Label>
              <Input
                id="ds-from"
                type="date"
                value={h.validFrom}
                onChange={(e) => setH((x) => ({ ...x, validFrom: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ds-to">Valid to</Label>
              <Input
                id="ds-to"
                type="date"
                value={h.validTo}
                onChange={(e) => setH((x) => ({ ...x, validTo: e.target.value }))}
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
            <div className="grid gap-3 sm:grid-cols-2">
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
