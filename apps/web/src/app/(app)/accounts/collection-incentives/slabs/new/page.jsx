'use client';

// New collection incentive slab sheet (BR-INC-09): in force from a date until a later sheet;
// collection ranges (from – to; leave the last To empty for "and above") → fixed incentive.
import { addDaysIso, businessDate, weekStart, zCollSlabSheet } from '@dcl/shared';
import { HandCoins, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

const blank = () => ({ from: '', to: '', amount: '' });

export default function NewCollectionSlabsPage() {
  const s = useSession();
  const router = useRouter();
  const [h, setH] = useState(() => ({
    validFrom: addDaysIso(weekStart(businessDate(new Date())), -7),
    remarks: '',
  }));
  const [slabs, setSlabs] = useState([blank()]);
  const [errors, setErrors] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (i, k, v) => setSlabs((x) => x.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  const save = async (e) => {
    e.preventDefault();
    const parsed = zCollSlabSheet.safeParse({
      validFrom: h.validFrom,
      remarks: h.remarks || null,
      slabs: slabs.map((r) => ({ ...r, to: r.to.trim() ? r.to : null })),
    });
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((i) => `${i.path.join(' › ')}: ${i.message}`));
      return;
    }
    setErrors([]);
    setBusy(true);
    setError(null);
    try {
      const r = await api('/collection-slabs', { method: 'POST', body: parsed.data });
      toast.success(`Slab sheet ${r.sheetNo} saved`);
      router.push('/accounts/collection-incentives');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={HandCoins}
        title="New collection slab sheet"
        subtitle="In force from the date until a later sheet. A customer's net collection of a week falls in one range and earns its fixed amount."
        crumbs={[
          { label: 'Accounts' },
          { label: 'Collection incentives', href: '/accounts/collection-incentives' },
          { label: 'New slab sheet' },
        ]}
      />
      <form onSubmit={save} noValidate className="space-y-4">
        <Section title="Slab sheet">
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
              <Label htmlFor="cs-from">Valid from</Label>
              <Input
                id="cs-from"
                type="date"
                value={h.validFrom}
                onChange={(e) => setH((x) => ({ ...x, validFrom: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="cs-rem">Remarks</Label>
              <Input
                id="cs-rem"
                maxLength={400}
                value={h.remarks}
                onChange={(e) => setH((x) => ({ ...x, remarks: e.target.value }))}
              />
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {slabs.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor={`cs-f-${i}`}>Collection from (Rs)</Label>
                  <Input
                    id={`cs-f-${i}`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={r.from}
                    onChange={(e) => set(i, 'from', e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`cs-t-${i}`}>To (Rs, empty = and above)</Label>
                  <Input
                    id={`cs-t-${i}`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={r.to}
                    onChange={(e) => set(i, 'to', e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`cs-a-${i}`}>Incentive (Rs)</Label>
                  <Input
                    id={`cs-a-${i}`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={r.amount}
                    onChange={(e) => set(i, 'amount', e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove slab ${i + 1}`}
                  disabled={slabs.length === 1}
                  onClick={() => setSlabs((x) => x.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSlabs((x) => [...x, blank()])}
            >
              <Plus className="size-4" /> Add slab
            </Button>
          </div>
        </Section>
        <div className="flex justify-end">
          <Button type="submit" disabled={busy || !s.can('incentive.run')}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
            slab sheet
          </Button>
        </div>
      </form>
    </>
  );
}
